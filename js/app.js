// Interface do Ronin Explorer web.
import * as rp from "./protocol.js";
import { Ronin, ROUTINES, PAN_ENDPOINTS, store } from "./ronin.js";
import { REMOTE_LEGEND, REMOTE_POSITIONS, remoteSvg } from "./remote.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) el.append(kid);
  return el;
};
const fmt = (v, d = 0) => (v === null || v === undefined ? "—" : Number(v).toFixed(d));

const ronin = new Ronin();
const AXES = ["TILT", "ROLL", "PAN"];
const AXIS_PT = { TILT: "Tilt (inclinar)", ROLL: "Roll (lateral)", PAN: "Pan (girar)" };

// ------------------------------------------------------------------ textos de ajuda
const HELP_GROUP = {
  "Zona morta do stick (deadband)": "Quanto o stick precisa sair do centro antes do gimbal começar a se mexer. Valor MAIOR = toques pequenos e tremidas no stick são ignorados (menos sensível).",
  "Velocidade máxima do stick (maximum speed)": "Velocidade máxima com o stick todo para um lado. No Ronin o parâmetro se chama 'expo': a resposta é suave no começo do curso do stick e acelera no fim, e este número define até onde ela chega. Valor MENOR = gimbal mais lento e menos sensível.",
  "Smoothing do stick (freio ao soltar)": "Como o gimbal para quando você solta o stick. 0 = para de repente. Valor MAIOR = desacelera suavemente até parar (bom para filmagem).",
  "Chave Function: velocidade do SmoothTrack": "A chave Function (lado esquerdo do controle remoto) tem 3 posições: lenta, normal e rápida. Cada posição usa estas velocidades do SmoothTrack, ou seja, a rapidez com que o gimbal acompanha o SEU movimento ao virar o corpo. Não muda a sensibilidade do stick. Com o controle ligado, estes valores têm prioridade sobre os do app.",
};
const HELP_TOGGLE = {
  "smooth_track_on[PAN]_0": "Ligado: o pan acompanha suavemente quando você vira o corpo. Desligado: o pan fica travado na direção atual.",
  "smooth_track_on[TILT]_0": "Ligado: o tilt acompanha quando você inclina a alça para cima ou para baixo. Desligado: o tilt fica travado.",
  "smooth_track_on[ROLL]_0": "Ligado: o roll acompanha a inclinação lateral da alça. Desligado: o horizonte fica sempre nivelado.",
  "roll_control_off_0": "Ligado: o roll pode ser comandado pelo controle remoto e pelo thumb controller. Desligado: o roll não aceita comando.",
  "silence_mode_0": "Reduz o ruído dos motores para gravar áudio em lugar silencioso. Em movimentos bruscos (correr) a estabilização fica pior. A DJI recomenda ajustar a rigidez à mão com ele ligado.",
  "sleep_recover_0": "Auto sleep: o Ronin entra em descanso sozinho quando fica parado.",
  "fast_follow_0": "Fast follow: o gimbal acompanha seu movimento mais rápido.",
  "camera_base_invert_0": "Use quando a base da câmera estiver montada invertida.",
  "motor_status_0": "Briefcase mode: para segurar o Ronin na posição de maleta. Desligado, o roll continua acompanhando.",
};
const SOFT = { window: 12, expo: 30, smoothing: 22 };  // sugestão "menos sensível" (só controle remoto)

const AX_PT = { pan: "Pan", tilt: "Tilt", roll: "Roll", PAN: "Pan", TILT: "Tilt", ROLL: "Roll" };
const SPEED_PT = { SLOW: "lenta", NORMAL: "normal", FAST: "rápida" };
function rowLabel(name) {
  let m = name.match(/^(remote|onboard)_(pan|tilt)_(window|expo|smoothing)_0$/);
  if (m) return `${m[1] === "remote" ? "Remoto" : "Alça (thumb)"} · ${AX_PT[m[2]]}`;
  m = name.match(/^(pan|tilt|roll)_speed_from_remote\[(\w+)\]_0$/);
  if (m) return `${AX_PT[m[1]]} · posição ${SPEED_PT[m[2]]}`;
  return name;
}
const GROUP_OF = {};
for (const [g, names] of Object.entries(rp.CONTROL_PARAMS)) for (const n of names) GROUP_OF[n] = g;
const TOGGLE_OF = Object.fromEntries(rp.TOGGLES.map((t) => [t[0], t]));
function friendly(name) {
  if (GROUP_OF[name]) return `${GROUP_OF[name].replace(/ \(.*\)$/, "")}: ${rowLabel(name)}`;
  if (TOGGLE_OF[name]) return TOGGLE_OF[name][1];
  if (name === "yaw_90_bias_0") return "Motores (1 = ligados, 0 = desligados)";
  if (PAN_ENDPOINTS.includes(name)) return `Limite do pan ${name.includes("LEFT") ? "esquerda" : "direita"}`;
  return name;
}
function showValue(name, v) {
  if (v === null || v === undefined) return "—";
  const t = TOGGLE_OF[name];
  if (t) return v === t[2] ? "ligado" : v === t[3] ? "desligado" : String(v);
  return String(v);
}

// ------------------------------------------------------------------ confirmação
function confirmDialog(title, intro, changes = null, yesLabel = "Confirmar") {
  const dlg = $("#confirm");
  $("#confirmTitle").textContent = title;
  const body = $("#confirmBody");
  body.replaceChildren(h("p", {}, intro));
  if (changes) {
    const tb = h("tbody");
    for (const [n, val] of Object.entries(changes)) {
      tb.append(h("tr", {}, h("td", {}, friendly(n)), h("td", { class: "num" }, showValue(n, ronin.v(n))),
        h("td", { class: "arrow" }, "→"), h("td", { class: "num" }, h("b", {}, showValue(n, val)))));
    }
    body.append(h("table", { class: "diff" }, h("thead", {}, h("tr", {}, h("th", {}, "Ajuste"), h("th", {}, "Antes"), h("th"), h("th", {}, "Depois"))), tb));
  }
  $("#confirmYes").textContent = yesLabel;
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => resolve(dlg.returnValue === "yes"), { once: true });
    dlg.returnValue = "";
    dlg.showModal();
  });
}

function needConnection() {
  if (ronin.connected) return false;
  log("Conecte ao Ronin primeiro.");
  confirmDialog("Ronin Explorer", "Conecte ao Ronin primeiro.", null, "Ok");
  return true;
}

// ------------------------------------------------------------------ registro
const logEl = $("#log");
function log(msg) {
  const t = new Date().toLocaleTimeString("pt-BR");
  logEl.textContent += `${t}  ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}
function download(filename, text, type = "application/json") {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ------------------------------------------------------------------ abas
$$(".tabs button").forEach((b) => b.addEventListener("click", () => {
  $$(".tabs button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $$(".tab").forEach((s) => { s.hidden = s.id !== `tab-${b.dataset.tab}`; });
  try { sessionStorage.setItem("ronin.tab", b.dataset.tab); } catch { /* ignora */ }
}));
try { const t = sessionStorage.getItem("ronin.tab"); if (t) $(`.tabs button[data-tab="${t}"]`)?.click(); } catch { /* ignora */ }
const setTopHeight = () => document.documentElement.style.setProperty("--top-h", `${$(".top").offsetHeight}px`);
addEventListener("resize", setTopHeight); setTopHeight();

// ------------------------------------------------------------------ suporte
if (!navigator.bluetooth) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const b = $("#unsupported");
  b.hidden = false;
  b.innerHTML = ios
    ? "<b>O Safari do iPhone não tem Bluetooth para sites.</b> Instale o navegador gratuito <b>Bluefy</b> (App Store) e abra este mesmo endereço nele."
    : (!isSecureContext
      ? "<b>Abra pelo endereço https.</b> O Bluetooth só funciona em página segura."
      : "<b>Este navegador não tem Web Bluetooth.</b> Use o Chrome (Android, Windows, Mac) ou o Edge. No iPhone, use o app Bluefy.");
  $("#btnConnect").disabled = true;
}

// ------------------------------------------------------------------ conexão
const modelSel = $("#model");
modelSel.value = String(store.get("modelo", 25));
modelSel.addEventListener("change", () => store.set("modelo", +modelSel.value));

$("#btnConnect").addEventListener("click", async () => {
  $("#btnConnect").disabled = true;
  try { await ronin.connect(+modelSel.value); }
  catch (e) {
    if (e.name !== "NotFoundError") log(`ERRO: ${e.message}`);
    else log("Nenhum aparelho escolhido.");
    await ronin.disconnect();
    setConnected(false);
  }
});
$("#btnDisconnect").addEventListener("click", () => ronin.disconnect());

function setConnected(on) {
  const st = $("#status");
  st.textContent = on ? "Conectado" : "Desconectado";
  st.className = `pill ${on ? "on" : "off"}`;
  $("#btnConnect").hidden = on; $("#btnConnect").disabled = !navigator.bluetooth;
  $("#btnDisconnect").hidden = !on;
  modelSel.disabled = on;
  updateButtons();
}
function updateButtons() {
  for (const b of $$(".needs-conn")) b.disabled = !ronin.connected || ronin.busy;
}

ronin.addEventListener("log", (e) => log(e.detail));
ronin.addEventListener("conexao", (e) => setConnected(e.detail));
ronin.addEventListener("info", (e) => { $("#fw").textContent = `Firmware: ${e.detail}`; });
ronin.addEventListener("chave", (e) => { modelSel.value = String(e.detail); });
ronin.addEventListener("rotina", (e) => { $("#routineStatus").textContent = e.detail; });
ronin.addEventListener("backup", () => renderBackups());
ronin.addEventListener("ocupado", (e) => {
  const st = $("#status");
  if (ronin.connected) { st.textContent = e.detail ? "Trabalhando…" : "Conectado"; st.className = `pill ${e.detail ? "busy" : "on"}`; }
  updateButtons();
});
let liveQueued = false;
ronin.addEventListener("valores", (e) => {
  for (const k of Object.keys(e.detail)) dirtyParams.add(+k);
  if (!liveQueued) { liveQueued = true; requestAnimationFrame(() => { liveQueued = false; refreshAll(); }); }
});
ronin.addEventListener("todos", () => { loadCtrlFields(); loadToggles(); refreshAll(); });

// ------------------------------------------------------------------ ao vivo
const axisEls = {};
for (const ax of AXES) {
  const el = h("div", { class: "axis" },
    h("div", { class: "name" }, AXIS_PT[ax]),
    h("div", { class: "ang" }, "—"),
    h("div", { class: "muted small" }, "Esforço do motor"),
    h("div", { class: "bar" }, h("i")),
    h("div", { class: "eff small" }, "—"));
  axisEls[ax] = el;
  $("#axes").append(el);
}
const STATUS = [
  ["temp", "Temperatura"], ["volt", "Tensão"], ["bat", "Bateria"], ["kill", "Motores"],
  ["brief", "Briefcase mode"], ["imu", "Calibração do sistema"], ["tune", "Auto Tune"],
  ["bal", "Teste de balanceamento"], ["uso", "Tempo de uso"],
];
const statEls = {};
for (const [k, label] of STATUS) {
  const v = h("div", { class: "v" }, "—");
  statEls[k] = v;
  $("#statusGrid").append(h("div", { class: "stat" }, h("div", { class: "k" }, label), v));
}

function refreshLive() {
  const v = (n) => ronin.v(n);
  for (const ax of AXES) {
    const el = axisEls[ax];
    const ang = v(`system_motor_atti[${ax}]_0`), eff = v(`system_motor_output[${ax}]_0`);
    $(".ang", el).textContent = ang === null ? "—" : `${ang.toFixed(2)}°`;
    const [txt, cls] = rp.effortLevel(eff);
    const effEl = $(".eff", el);
    effEl.textContent = eff === null ? "—" : `${eff}  ·  ${txt}`;
    effEl.className = `eff small ${cls}`;
    const bar = $(".bar i", el);
    const pct = eff === null ? 0 : Math.min(50, Math.abs(eff) / 5000 * 50);
    bar.style.left = eff !== null && eff < 0 ? `${50 - pct}%` : "50%";
    bar.style.width = `${pct}%`;
    bar.className = cls;
  }
  const t = v("system_temp_0"), volt = v("system_voltage_0"), bat = v("capacity_percentage_0");
  statEls.temp.textContent = t === null ? "—" : `${t.toFixed(1)} °C`;
  statEls.volt.textContent = volt === null ? "—" : `${volt.toFixed(2)} V`;
  statEls.bat.textContent = bat === null ? "—" : `${bat}%`;
  const k = v("yaw_90_bias_0");
  statEls.kill.textContent = k === null ? "—" : k === 1 ? "ligados" : "DESLIGADOS (soltos)";
  const b = v("motor_status_0");
  statEls.brief.textContent = b === null ? "—" : b === 0 ? "ligado" : "desligado";
  statEls.imu.textContent = rp.calibrationText(v("imu_self_cali_status_0"));
  statEls.tune.textContent = rp.autotuneText(v("adaptation_0"));
  const pt = v("imu_pitch_balance_state_0"), rl = v("imu_roll_balance_state_0");
  statEls.bal.textContent = pt === null ? "—" : `tilt: ${rp.BALANCE[pt] ?? pt} · roll: ${rp.BALANCE[rl] ?? rl}`;
  const parts = ["day", "hour", "minute", "second"].map((u) => v(`runtime_${u}_0`));
  if (!parts.includes(null)) statEls.uso.textContent = `${parts[0]}d ${parts[1]}h ${parts[2]}min ${parts[3]}s`;
  $("#motorNow").textContent = k === null ? "" : `(no Ronin: motores ${k === 1 ? "ligados" : "desligados"})`;
  const l = v(PAN_ENDPOINTS[0]), r = v(PAN_ENDPOINTS[1]);
  $("#panNow").textContent = l === null ? "" : `Limites do pan agora: esquerda ${l}°, direita ${r}°${l === 0 && r === 0 ? " (360° liberado)" : ""}.`;
  refreshDiag();
}

function refreshDiag() {
  const notes = [];
  for (const ax of AXES) {
    const eff = ronin.v(`system_motor_output[${ax}]_0`);
    if (eff !== null && Math.abs(eff) / 5000 >= 0.30) {
      notes.push(`• ${AXIS_PT[ax]}: motor fazendo muito esforço (${(Math.abs(eff) / 50).toFixed(0)}%). Rebalanceie a câmera nesse eixo antes de calibrar.`);
    }
  }
  if (ronin.v("imu_self_cali_status_0") === 102) notes.push("• A última calibração do sistema não terminou bem (102). Vale refazer com o Ronin parado sobre superfície firme.");
  for (const [nm, label] of [["imu_pitch_balance_state_0", "tilt"], ["imu_roll_balance_state_0", "roll"]]) {
    if (ronin.v(nm) === 2) notes.push(`• Teste de balanceamento marcou ${label} como Ruim.`);
  }
  const temp = ronin.v("system_temp_0");
  if (temp !== null && temp > 60) notes.push(`• Temperatura alta (${temp.toFixed(0)} °C).`);
  if (ronin.v("yaw_90_bias_0") === 0) notes.push("• Motores desligados (Motor Kill). Ligue na aba Funções e perfis.");
  if (!notes.length && Object.keys(ronin.values).length) {
    notes.push("Nada fora do normal nas leituras atuais. Mexa o gimbal e observe o esforço dos motores: com a câmera bem balanceada, ele fica perto de 0.");
  }
  if (notes.length) $("#diag").textContent = notes.join("\n");
}

// ------------------------------------------------------------------ calibração
$$("[data-routine]").forEach((b) => b.addEventListener("click", async () => {
  if (needConnection()) return;
  const r = b.dataset.routine, cfg = ROUTINES[r];
  const extra = r === "autotune"
    ? "O Ronin vai mexer os motores sozinho para medir a câmera e depois grava a nova rigidez. Mantenha a câmera montada como vai usar e não toque no gimbal."
    : "Deixe o Ronin no suporte, parado numa superfície firme, e não toque nele.";
  if (!(await confirmDialog(`Iniciar ${cfg.titulo}?`, extra, { [cfg.param]: cfg.valor }, "Iniciar"))) return;
  $("#routineStatus").textContent = "Começando…";
  await ronin.runRoutine(r);
}));
$("#btnPan360").addEventListener("click", async () => {
  if (needConnection()) return;
  if (!(await confirmDialog("Liberar o giro de 360° no pan?", "Os limites atuais ficam guardados neste aparelho para poder voltar.",
    { [PAN_ENDPOINTS[0]]: 0, [PAN_ENDPOINTS[1]]: 0 }, "Liberar"))) return;
  await ronin.setPan360(true);
});
$("#btnPanBack").addEventListener("click", async () => {
  if (needConnection()) return;
  const old = store.get("pan_antes_do_360", { esquerda: 90, direita: 90 });
  if (!(await confirmDialog("Voltar os limites do pan?", store.get("pan_antes_do_360") ? "Volta para os valores guardados antes do 360°." : "Não há valores guardados neste aparelho; volta para o padrão de fábrica (90°/90°).",
    { [PAN_ENDPOINTS[0]]: old.esquerda, [PAN_ENDPOINTS[1]]: old.direita }, "Voltar"))) return;
  await ronin.setPan360(false);
});

// ------------------------------------------------------------------ controle
const ctrlInputs = {};
for (const [group, names] of Object.entries(rp.CONTROL_PARAMS)) {
  const box = h("div", { class: "group card" }, h("h3", {}, group), h("p", { class: "help" }, HELP_GROUP[group]));
  for (const n of names) {
    const p = rp.BY_NAME.get(n);
    const inp = h("input", { type: "number", inputmode: "numeric", min: p.min, max: p.max, step: 1, "aria-label": `${group} ${rowLabel(n)}` });
    const now = h("div", { class: "now" }, `no Ronin: —  ·  padrão: ${p.default}  ·  faixa ${p.min}–${p.max}`);
    const row = h("div", { class: "prow" }, h("label", {}, rowLabel(n)), inp, now);
    inp.addEventListener("input", ctrlMarkDirty);
    ctrlInputs[n] = { inp, now, row, p };
    box.append(row);
  }
  $("#ctrlGroups").append(box);
}
function loadCtrlFields() {
  for (const [n, { inp, now, p }] of Object.entries(ctrlInputs)) {
    const cur = ronin.v(n);
    inp.value = cur === null ? "" : cur;
    now.textContent = `no Ronin: ${cur ?? "—"}  ·  padrão: ${p.default}  ·  faixa ${p.min}–${p.max}`;
  }
  ctrlMarkDirty();
}
function ctrlRead() {
  const changes = {}, bad = [];
  for (const [n, { inp, row }] of Object.entries(ctrlInputs)) {
    const txt = inp.value.trim();
    row.classList.remove("changed");
    if (txt === "") continue;
    const val = Number(txt);
    if (!Number.isInteger(val) || !rp.isAllowed(n, val)) { bad.push(rowLabel(n)); continue; }
    if (val !== ronin.v(n)) { changes[n] = val; row.classList.add("changed"); }
  }
  return { changes, bad };
}
function ctrlMarkDirty() {
  const { changes, bad } = ctrlRead();
  const n = Object.keys(changes).length, st = $("#ctrlStatus");
  st.className = n || bad.length ? "dirty" : "muted";
  st.textContent = bad.length ? `Fora da faixa: ${bad.join(", ")}`
    : n ? `⚠ ${n} alteração(ões) ainda NÃO enviada(s) ao Ronin.` : (ronin.connected ? "Campos iguais ao que está no Ronin." : "Nada alterado.");
}
$("#btnCtrlSoft").addEventListener("click", () => {
  for (const [n, { inp }] of Object.entries(ctrlInputs)) {
    if (!n.startsWith("remote_")) continue;
    for (const [key, val] of Object.entries(SOFT)) if (n.includes(`_${key}_`)) inp.value = val;
  }
  ctrlMarkDirty();
  log("Sugestão preenchida só para o controle remoto. Nada foi gravado ainda.");
});
$("#btnCtrlUndo").addEventListener("click", loadCtrlFields);
$("#btnCtrlRead").addEventListener("click", async () => { await ronin.fresh(rp.PROFILE_PARAMS); loadCtrlFields(); loadToggles(); });
$("#btnCtrlSave").addEventListener("click", async () => {
  if (needConnection()) return;
  const { changes, bad } = ctrlRead();
  if (bad.length) return confirmDialog("Valores fora da faixa", bad.join(", "), null, "Ok");
  if (!Object.keys(changes).length) return confirmDialog("Nada para salvar", "Nada mudou em relação ao que está no Ronin.", null, "Ok");
  if (!(await confirmDialog("Gravar no Ronin?", "Um backup do que está no Ronin agora será guardado antes.", changes, "Gravar"))) return;
  const res = await ronin.writeChanges(changes);
  if (res) $("#ctrlStatus").textContent = res.msg || $("#ctrlStatus").textContent;
});

// ------------------------------------------------------------------ funções
const toggleEls = {};
for (const [n, label] of rp.TOGGLES) {
  const inp = h("input", { type: "checkbox", "aria-label": label });
  const now = h("div", { class: "now muted small" }, "(no Ronin: —)");
  inp.addEventListener("change", fnMarkDirty);
  toggleEls[n] = { inp, now };
  $("#toggles").append(h("div", { class: "toggle" }, h("b", {}, label), h("label", { class: "switch" }, inp, h("span")),
    h("p", { class: "help" }, HELP_TOGGLE[n]), now));
}
function loadToggles() {
  for (const [n, , on] of rp.TOGGLES) {
    const cur = ronin.v(n), { inp, now } = toggleEls[n];
    const valid = rp.validValue(n, cur);
    inp.checked = cur === on;
    inp.disabled = !valid;
    now.textContent = `(no Ronin: ${!valid ? (cur === null ? "—" : `não disponível neste firmware: ${cur}`) : showValue(n, cur)})`;
  }
  fnMarkDirty();
}
function fnPending() {
  const out = {};
  for (const [n, , on, off] of rp.TOGGLES) {
    const cur = ronin.v(n), want = toggleEls[n].inp.checked ? on : off;
    if (rp.validValue(n, cur) && want !== cur) out[n] = want;
  }
  return out;
}
function fnMarkDirty() {
  const n = Object.keys(fnPending()).length, st = $("#fnStatus");
  st.className = n ? "dirty" : "muted";
  st.textContent = n ? `⚠ ${n} alteração(ões) ainda NÃO enviada(s) ao Ronin.` : (ronin.connected ? "Igual ao que está no Ronin." : "Nada alterado.");
}
$("#btnFnSave").addEventListener("click", async () => {
  if (needConnection()) return;
  const changes = fnPending();
  if (!Object.keys(changes).length) return confirmDialog("Nada para salvar", "Nada mudou em relação ao que está no Ronin.", null, "Ok");
  if (!(await confirmDialog("Gravar no Ronin?", "Um backup do que está no Ronin agora será guardado antes.", changes, "Gravar"))) return;
  const res = await ronin.writeChanges(changes);
  if (res) $("#fnStatus").textContent = res.msg || "";
});
$("#btnMotorOff").addEventListener("click", async () => {
  if (needConnection()) return;
  if (!(await confirmDialog("Desligar os motores?", "Todos os eixos ficam soltos: SEGURE a câmera.", { yaw_90_bias_0: 0 }, "Desligar"))) return;
  await ronin.motorKill(false);
});
$("#btnMotorOn").addEventListener("click", async () => {
  if (needConnection()) return;
  if (!(await confirmDialog("Ligar os motores?", "Confira se o gimbal está na posição normal de uso.", { yaw_90_bias_0: 1 }, "Ligar"))) return;
  await ronin.motorKill(true);
});

// ------------------------------------------------------------------ perfis
function currentProfile() {
  const vals = {};
  for (const n of rp.PROFILE_PARAMS) { const v = ronin.v(n); if (rp.validValue(n, v)) vals[n] = v; }
  return vals;
}
function renderProfiles() {
  const list = store.get("perfis", []);
  const box = $("#profiles");
  box.replaceChildren(...(list.length ? list.map((p, i) => h("div", { class: "item" },
    h("div", { class: "t" }, h("b", {}, p.nome), h("div", { class: "muted small" }, `${new Date(p.criado_em).toLocaleString("pt-BR")} · ${Object.keys(p.parametros).length} ajustes`)),
    h("button", { class: "needs-conn", onclick: () => applyProfile(p) }, "Enviar ao Ronin"),
    h("button", { onclick: () => download(`perfil_${p.nome.replace(/[^\w-]+/g, "_")}.json`, JSON.stringify(p, null, 1)) }, "Baixar"),
    h("button", { onclick: async () => {
      if (!(await confirmDialog("Apagar perfil?", `"${p.nome}" será apagado deste aparelho.`, null, "Apagar"))) return;
      const l = store.get("perfis", []); l.splice(i, 1); store.set("perfis", l); renderProfiles();
    } }, "Apagar"))) : [h("div", { class: "muted small" }, "Nenhum perfil salvo neste aparelho.")]));
  updateButtons();
}
$("#btnProfileSave").addEventListener("click", () => {
  const vals = currentProfile();
  if (!Object.keys(vals).length) return confirmDialog("Ronin Explorer", "Conecte e leia os parâmetros primeiro.", null, "Ok");
  const nome = $("#profileName").value.trim() || `perfil ${new Date().toLocaleString("pt-BR")}`;
  const p = { nome, criado_em: new Date().toISOString(), parametros: vals };
  const list = store.get("perfis", []); list.unshift(p);
  if (!store.set("perfis", list)) log("Não consegui guardar no navegador; baixando o arquivo.");
  download(`perfil_${nome.replace(/[^\w-]+/g, "_")}.json`, JSON.stringify(p, null, 1));
  $("#profileName").value = "";
  log(`Perfil salvo: ${nome} (${Object.keys(vals).length} ajustes)`);
  renderProfiles();
});
$("#profileFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const params = data.parametros || data;
    const p = { nome: data.nome || f.name.replace(/\.json$/i, ""), criado_em: data.criado_em || new Date().toISOString(), parametros: params };
    const list = store.get("perfis", []); list.unshift(p); store.set("perfis", list);
    renderProfiles();
    log(`Perfil aberto: ${p.nome}`);
  } catch (err) { log(`Arquivo de perfil inválido: ${err.message}`); }
});
async function applyProfile(p) {
  if (needConnection()) return;
  const changes = {}, ignored = [];
  for (const [n, raw] of Object.entries(p.parametros)) {
    const val = Number(raw);
    if (!rp.PROFILE_PARAMS.includes(n) || !rp.isAllowed(n, val)) { ignored.push(n); continue; }
    if (val !== ronin.v(n) && rp.validValue(n, ronin.v(n))) changes[n] = val;
  }
  if (ignored.length) log(`Perfil: ignorados (fora da lista permitida ou da faixa): ${ignored.join(", ")}`);
  if (!Object.keys(changes).length) return confirmDialog("Nada para enviar", "O Ronin já está com os valores deste perfil.", null, "Ok");
  if (!(await confirmDialog(`Enviar o perfil "${p.nome}"?`, "Um backup do que está no Ronin agora será guardado antes.", changes, "Gravar"))) return;
  await ronin.writeChanges(changes);
}

// ------------------------------------------------------------------ controle remoto
$("#remoteDrawing").innerHTML = remoteSvg();
const rcLive = {};
REMOTE_LEGEND.forEach(([titulo, texto, canal], k) => {
  const n = k + 1;
  const live = canal === null ? null : h("div", { class: "live" }, "ao vivo: —");
  if (live) rcLive[canal] = { live, n };
  $("#remoteLegend").append(h("li", {}, h("b", {}, h("span", { class: "n" }, String(n)), titulo), h("div", { class: "small" }, texto), live));
});
function refreshRemote() {
  for (const [canal, { live, n }] of Object.entries(rcLive)) {
    const val = ronin.v(`ctrl_channel[${canal}]_0`);
    let txt = `ao vivo: ${val ?? "—"}`;
    const pos = REMOTE_POSITIONS[n];
    if (pos && val !== null) txt += `  → posição provável: ${Object.keys(pos).reduce((a, b) => (Math.abs(pos[a] - val) <= Math.abs(pos[b] - val) ? a : b))}`;
    live.textContent = txt;
  }
}

// ------------------------------------------------------------------ parâmetros
const dirtyParams = new Set();
const paramRows = new Map();
const tbody = $("#paramTable tbody");
for (const p of rp.BY_INDEX.values()) {
  const val = h("td", { class: "num" }, "—");
  const tr = h("tr", { "data-name": p.name.toLowerCase() }, h("td", { class: "num" }, String(p.index)),
    h("td", {}, (rp.ALLOWED_WRITES[p.name] ? "✎ " : "") + p.name), val,
    h("td", { class: "num" }, String(Number(p.default.toFixed(3)))), h("td", { class: "num" }, `${p.min} – ${p.max}`));
  paramRows.set(p.index, { tr, val, p });
  tbody.append(tr);
}
function refreshParams() {
  for (const i of dirtyParams) {
    const r = paramRows.get(i); if (!r) continue;
    const v = ronin.values[i];
    r.val.textContent = v === undefined ? "—" : (r.p.kind === 8 ? v.toFixed(2) : String(v));
    r.tr.classList.toggle("changed", v !== undefined && r.p.kind !== 8 && v !== r.p.default && !!(r.p.attribute & 8));
  }
  dirtyParams.clear();
}
$("#paramFilter").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase().trim();
  for (const { tr } of paramRows.values()) tr.hidden = q && !tr.dataset.name.includes(q);
});
$("#btnReadAll").addEventListener("click", () => ronin.readAll());
$("#btnBackup").addEventListener("click", () => {
  if (!Object.keys(ronin.values).length) return confirmDialog("Ronin Explorer", "Conecte e leia os parâmetros primeiro.", null, "Ok");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  download(`ronin_backup_${stamp}.json`, JSON.stringify(ronin.namedValues(), null, 1));
});

// ------------------------------------------------------------------ registro e backups
$("#btnCapture").addEventListener("click", () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  download(`ronin_${stamp}.jsonl`, ronin.capture.map((x) => JSON.stringify(x)).join("\n") + "\n", "application/x-ndjson");
});
$("#btnClearLog").addEventListener("click", () => { logEl.textContent = ""; });
function renderBackups() {
  const list = store.get("backups", []);
  $("#backups").replaceChildren(...(list.length ? list.map((b) => h("div", { class: "item" },
    h("div", { class: "t" }, h("b", {}, b.id), h("div", { class: "muted small" }, `${new Date(b.criado_em).toLocaleString("pt-BR")} · ${Object.keys(b.valores).length} valores`)),
    h("button", { onclick: () => download(`${b.id}.json`, JSON.stringify(b.valores, null, 1)) }, "Baixar"))) : [h("div", { class: "muted small" }, "Nenhum backup ainda.")]));
}

function refreshAll() { refreshLive(); refreshRemote(); refreshParams(); }

// ------------------------------------------------------------------ início
renderProfiles();
renderBackups();
setConnected(false);
log("Pronto. Feche o app da DJI no celular (o Ronin aceita uma conexão por vez) e toque em Conectar.");
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
