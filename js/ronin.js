// Conexão Web Bluetooth com o Ronin e as operações (leitura, rotinas, gravações com travas).
// Versão web do BleWorker do ronin_explorer.py.
import * as rp from "./protocol.js";

const POLL_MS = 400;
const ACK_TIMEOUT_MS = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);

export const ROUTINES = {
  autotune: { titulo: "Auto Tune Stability", param: "adaptation_0", valor: 1, limiteS: 180 },
  imu: { titulo: "Calibração do sistema (IMU)", param: "imu_self_cali_status_0", valor: 101, limiteS: 240 },
};
const MAX_EFFORT = 1500;      // 30% de 5000: acima disso a câmera não está balanceada
const MAX_TEMP_START = 55;    // °C para começar
const MAX_TEMP_RUN = 65;      // °C durante a rotina
const MIN_BATTERY = 25;       // %
const MAX_MOVE_DEG = 1.0;     // variação de ângulo aceita enquanto confere se está parado
export const PAN_ENDPOINTS = ["pan_endpoint[LIMIT_PAN_LEFT]_0", "pan_endpoint[LIMIT_PAN_RIGHT]_0"];

// ------------------------------------------------------------------ armazenamento local
export const store = {
  get(k, def = null) {
    try { const v = localStorage.getItem("ronin." + k); return v === null ? def : JSON.parse(v); }
    catch { return def; }
  },
  set(k, v) { try { localStorage.setItem("ronin." + k, JSON.stringify(v)); return true; } catch { return false; } },
};

export function saveBackup(kind, values) {
  const list = store.get("backups", []);
  const item = { id: `${kind}_${stamp()}`, tipo: kind, criado_em: new Date().toISOString(), valores: values };
  list.unshift(item);
  store.set("backups", list.slice(0, 30));
  return item;
}

export class Ronin extends EventTarget {
  constructor() {
    super();
    this.device = null; this.writeChar = null; this.notifyChar = null;
    this.parser = new rp.StreamParser();
    this.values = {};            // índice -> valor
    this.pending = new Map();    // seq -> resolve
    this.seq = 0; this.key = rp.DEFAULT_KEY; this.okReplies = 0;
    this.polling = false; this.busy = false;
    this.capture = [];           // registro da sessão (baixável como .jsonl)
    this._tx = Promise.resolve();
  }

  // ---------------- eventos para a interface
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  log(msg) { this.emit("log", msg); }
  say(msg) { this.emit("rotina", msg); this.log(msg); }
  record(tipo, data = {}) {
    this.capture.push({ t: Date.now() / 1000, tipo, ...data });
    if (this.capture.length > 50000) this.capture.splice(0, 10000);
  }

  get connected() { return !!(this.device && this.device.gatt && this.device.gatt.connected && this.writeChar); }
  v(name) { const x = this.values[rp.idx(name)]; return x === undefined ? null : x; }

  // ---------------- conexão
  async connect(key) {
    if (!navigator.bluetooth) throw new Error("Este navegador não tem Web Bluetooth.");
    this.key = key;
    const serviceUuid = rp.BASE_UUID(rp.SERVICE_PREFIX);
    this.log("Escolha o Ronin na lista do navegador…");
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true, optionalServices: [serviceUuid],
    });
    this.device = device;
    device.addEventListener("gattserverdisconnected", () => this._onDisconnected());
    this.log(`Conectando a ${device.name || "(sem nome)"}…`);
    let server = null;
    for (let n = 1; n <= 3 && !server; n++) {
      try { server = await device.gatt.connect(); }
      catch (e) { this.log(`Tentativa ${n} falhou: ${e.message}`); await sleep(800); }
    }
    if (!server) throw new Error("Não consegui conectar. Feche o app da DJI no celular e tente de novo.");
    let service;
    try { service = await server.getPrimaryService(serviceUuid); }
    catch { throw new Error("Este aparelho não tem o serviço do Ronin (000055f1). Confira se escolheu o Ronin."); }
    for (const ch of await service.getCharacteristics()) {
      const u = ch.uuid.toLowerCase();
      if (u.startsWith(rp.NOTIFY_PREFIX)) this.notifyChar = ch;
      else if (u.startsWith(rp.WRITE_PREFIX)) this.writeChar = ch;
    }
    if (!this.notifyChar || !this.writeChar) throw new Error("Características do Ronin não encontradas.");
    this.notifyChar.addEventListener("characteristicvaluechanged", (ev) => {
      const dv = ev.target.value;
      this._onNotify(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength));
    });
    await this.notifyChar.startNotifications();
    this.record("conectado", { nome: device.name, chave_crc: this.key });
    this.emit("conexao", true);
    this.log("Conectado. Lendo informações do aparelho…");
    await this.readDeviceInfo();
    await this.readAll();
    if (this.okReplies === 0) {
      this.log("O Ronin não respondeu. Feche o app da DJI no celular ou troque o modelo e conecte de novo.");
    }
    this.polling = true;
    this._pollLoop();
  }

  async disconnect() {
    this.polling = false;
    try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch { /* ignora */ }
  }

  _onDisconnected() {
    this.polling = false;
    for (const resolve of this.pending.values()) resolve(null);
    this.pending.clear();
    this.record("desconectado");
    this.emit("conexao", false);
    this.log("Desconectado.");
  }

  _onNotify(data) {
    this.record("rx", { hex: rp.toHex(data) });
    for (const fr of this.parser.feed(data)) {
      const named = {};
      for (const [k, val] of Object.entries(fr.values)) named[rp.BY_INDEX.get(+k).name] = val;
      this.record("quadro", { cmd: fr.cmdId, nome: fr.name, seq: fr.seq, chave: fr.key, valores: named, info: fr.info });
      if (Object.keys(fr.values).length) {
        Object.assign(this.values, fr.values);
        this.emit("valores", fr.values);
      }
      if (fr.info) this.emit("info", fr.info);
      if (fr.cmdId === rp.CMD_AUTO_REPLY) continue;
      let resolve = this.pending.get(fr.seq);
      if (resolve) this.pending.delete(fr.seq);
      else if (fr.cmdId === rp.CMD_DEVICE_INFO_ACK && this.pending.has(this.infoSeq)) {
        resolve = this.pending.get(this.infoSeq);  // o Ronin responde a info com sequência 0
        this.pending.delete(this.infoSeq);
      }
      if (resolve) resolve(fr);
      if (fr.key !== this.key) {
        this.log(`Respostas vêm com a chave ${fr.key}; ajustando automaticamente.`);
        this.key = fr.key;
        this.emit("chave", fr.key);
      }
    }
  }

  _nextSeq() { this.seq = this.seq < 9999 ? this.seq + 1 : 1; return this.seq; }

  async _write(part) {
    const c = this.writeChar;
    if (c.writeValueWithoutResponse) await c.writeValueWithoutResponse(part);
    else await c.writeValue(part);
  }

  /** Envia um quadro em blocos de 20 bytes e espera a resposta com a mesma sequência. */
  async _send(frame, seq) {
    if (!this.connected) return null;
    const reply = new Promise((resolve) => {
      this.pending.set(seq, resolve);
      setTimeout(() => { if (this.pending.get(seq) === resolve) { this.pending.delete(seq); resolve(null); } }, ACK_TIMEOUT_MS + 400);
    });
    this.record("tx", { hex: rp.toHex(frame) });
    // não misturar pedaços de dois quadros
    const job = this._tx.then(async () => {
      for (const part of rp.chunks(frame)) { await this._write(part); await sleep(20); }
    });
    this._tx = job.catch(() => {});
    try { await job; } catch (e) { this.pending.delete(seq); this.log(`Erro ao enviar: ${e.message}`); return null; }
    const fr = await reply;
    if (fr) this.okReplies++;
    return fr;
  }

  async readDeviceInfo() {
    const seq = this.infoSeq = this._nextSeq();
    const fr = await this._send(rp.buildDeviceInfoRequest(seq, this.key), seq);
    if (!fr) this.log("Sem resposta ao pedido de informações do aparelho.");
  }

  async readParams(indexes) {
    for (const batch of rp.batchIndexes(indexes)) {
      const seq = this._nextSeq();
      await this._send(rp.buildParamRequest(seq, batch, this.key), seq);
    }
  }

  async readAll() {
    this.log("Lendo todos os parâmetros…");
    await this.readParams([...rp.BY_INDEX.keys()].sort((a, b) => a - b));
    const n = Object.keys(this.values).length;
    this.log(`Leitura completa: ${n} de ${rp.BY_INDEX.size} parâmetros.`);
    this.emit("todos", null);
  }

  async _pollLoop() {
    const live = [...rp.LIVE.map(rp.idx), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => rp.idx(`ctrl_channel[${i}]_0`))];
    while (this.polling && this.connected) {
      await this.readParams(live);
      await sleep(POLL_MS);
    }
  }

  async fresh(names) {
    await this.readParams(names.map(rp.idx));
    const out = {};
    for (const n of names) out[n] = this.v(n);
    return out;
  }

  _ready() {
    if (!this.connected || this.okReplies === 0) { this.say("O Ronin não está conectado ou não está respondendo."); return false; }
    return true;
  }

  async _writeOne(name, value) {
    const seq = this._nextSeq();
    this.record("gravacao", { param: name, valor: value });
    return this._send(rp.buildParamWrite(seq, name, value, this.key), seq);  // recusa o que não está na lista
  }

  async _exclusive(fn) {
    if (this.busy) { this.say("Já existe uma operação em andamento. Espere terminar."); return; }
    this.busy = true; this.emit("ocupado", true);
    try { return await fn(); }
    catch (e) { this.say(`Erro: ${e.message}`); }
    finally { this.busy = false; this.emit("ocupado", false); }
  }

  // ---------------- travas de segurança das rotinas
  async checkSafe() {
    if (!this.connected || this.okReplies === 0) return ["O Ronin não está conectado ou não está respondendo."];
    const v = await this.fresh(rp.LIVE);
    if (Object.values(v).includes(null)) return ["Algumas leituras não chegaram; tente de novo."];
    const problems = [];
    if (v["yaw_90_bias_0"] !== 1) problems.push("Os motores estão desligados (Motor Kill). Ligue os motores primeiro.");
    if (v["adaptation_0"] === 1) problems.push("Já existe um Auto Tune em andamento.");
    if (v["imu_self_cali_status_0"] >= 1 && v["imu_self_cali_status_0"] <= 100) problems.push("Já existe uma calibração do sistema em andamento.");
    for (const ax of ["TILT", "ROLL", "PAN"]) {
      const e = Math.abs(v[`system_motor_output[${ax}]_0`]);
      if (e > MAX_EFFORT) problems.push(`Motor ${ax} fazendo esforço demais (${(e / 50).toFixed(0)}%). Rebalanceie a câmera antes.`);
    }
    if (v["system_temp_0"] > MAX_TEMP_START) problems.push(`Temperatura alta (${v["system_temp_0"].toFixed(0)} °C). Espere esfriar.`);
    if (v["capacity_percentage_0"] < MIN_BATTERY) problems.push(`Bateria baixa (${v["capacity_percentage_0"]}%).`);
    // parado: 5 leituras dos ângulos em ~2 s
    const angles = ["TILT", "ROLL", "PAN"].map((a) => `system_motor_atti[${a}]_0`);
    const samples = [];
    for (let k = 0; k < 5; k++) { samples.push(Object.values(await this.fresh(angles))); await sleep(400); }
    ["TILT", "ROLL", "PAN"].forEach((ax, k) => {
      const col = samples.map((s) => s[k]).filter((x) => x !== null);
      if (col.length && Math.max(...col) - Math.min(...col) > MAX_MOVE_DEG) {
        problems.push(`O gimbal está se mexendo no eixo ${ax}. Deixe-o parado numa superfície firme.`);
      }
    });
    return problems;
  }

  // ---------------- rotinas automáticas
  runRoutine(routine) {
    return this._exclusive(async () => {
      const cfg = ROUTINES[routine];
      this.say(`Conferindo as travas de segurança para ${cfg.titulo}…`);
      const problems = await this.checkSafe();
      if (problems.length) { this.say("Não comecei. " + problems.join(" ")); return false; }
      await this.readAll();  // backup de tudo antes, porque o Auto Tune muda a rigidez
      const bk = saveBackup(`antes_${routine}`, this.namedValues());
      this.emit("backup", bk);
      this.say(`Backup dos parâmetros salvo (${bk.id}). Iniciando ${cfg.titulo}…`);
      const fr = await this._writeOne(cfg.param, cfg.valor);
      if (!fr) this.say("O Ronin não confirmou o comando. Vou acompanhar mesmo assim por alguns segundos.");
      else if (fr.result !== 0 && fr.result !== null) {
        this.say(`O Ronin recusou o comando (código ${fr.result}). Nada foi iniciado.`); return false;
      }
      return this._monitor(routine, cfg);
    });
  }

  async _monitor(routine, cfg) {
    const start = Date.now(); let started = false, warned = false;
    const p = rp.idx(cfg.param);
    for (;;) {
      await sleep(500);
      if (!this.connected) {
        this.say("A conexão caiu durante a rotina. O Ronin continua sozinho; deixe-o parado até terminar e depois reconecte para conferir.");
        return false;
      }
      await this.readParams([p]);
      const val = this.values[p] ?? null, temp = this.v("system_temp_0");
      const elapsed = (Date.now() - start) / 1000;
      if (temp !== null && temp > MAX_TEMP_RUN && !warned) {
        warned = true;
        this.say(`ATENÇÃO: temperatura em ${temp.toFixed(0)} °C. Se continuar subindo, desligue o Ronin no botão de energia.`);
      }
      if (routine === "autotune") {
        if (val === 1) { started = true; this.emit("rotina", `Auto Tune em andamento… ${elapsed.toFixed(0)} s`); }
        else if (val === 101 || (started && val === 0)) {
          await this.readAll();
          this.say(`Auto Tune concluído em ${elapsed.toFixed(0)} s. Veja a nova rigidez na aba Parâmetros (o backup de antes está na aba Registro).`);
          return true;
        }
      } else {
        if (val !== null && val >= 1 && val <= 100) { started = true; this.emit("rotina", `Calibrando o sistema… ${val}%`); }
        else if (started && val === 101) { this.say(`Calibração do sistema concluída (101) em ${elapsed.toFixed(0)} s.`); return true; }
        else if (started && val === 102) {
          this.say("A calibração do sistema falhou (102). Normalmente é porque o gimbal se mexeu. Deixe-o bem parado e tente de novo.");
          return false;
        }
      }
      if (!started && elapsed > 10) { this.say("O Ronin não começou a rotina em 10 s. Nada mudou."); return false; }
      if (elapsed > cfg.limiteS) {
        this.say(`Passou de ${cfg.limiteS} s sem terminar (valor atual ${val}). Não há comando para cancelar; se o gimbal estiver estranho, desligue-o no botão de energia.`);
        return false;
      }
    }
  }

  // ---------------- pan 360°
  setPan360(liberar) {
    return this._exclusive(async () => {
      if (!this._ready()) return;
      const v = await this.fresh([...PAN_ENDPOINTS, "adaptation_0", "imu_self_cali_status_0"]);
      if (Object.values(v).includes(null)) { this.say("Não consegui ler os limites do pan; tente de novo."); return; }
      if (v["adaptation_0"] === 1 || (v["imu_self_cali_status_0"] >= 1 && v["imu_self_cali_status_0"] <= 100)) {
        this.say("Há uma rotina automática em andamento. Espere terminar."); return;
      }
      const [left, right] = [v[PAN_ENDPOINTS[0]], v[PAN_ENDPOINTS[1]]];
      let alvo;
      if (liberar) {
        if (left === 0 && right === 0) { this.say("O pan já está liberado para 360° (limites em 0)."); return; }
        store.set("pan_antes_do_360", { esquerda: left, direita: right });
        saveBackup("limites_pan_antes_do_360", { [PAN_ENDPOINTS[0]]: left, [PAN_ENDPOINTS[1]]: right });
        alvo = { [PAN_ENDPOINTS[0]]: 0, [PAN_ENDPOINTS[1]]: 0 };
        this.say(`Limites atuais: esquerda ${left}°, direita ${right}° (guardados). Liberando 360°…`);
      } else {
        const old = store.get("pan_antes_do_360", { esquerda: 90, direita: 90 });  // padrão de fábrica
        alvo = { [PAN_ENDPOINTS[0]]: Math.trunc(old.esquerda), [PAN_ENDPOINTS[1]]: Math.trunc(old.direita) };
        this.say(`Voltando os limites do pan para esquerda ${old.esquerda}°, direita ${old.direita}°…`);
      }
      for (const [name, value] of Object.entries(alvo)) {
        const fr = await this._writeOne(name, value);
        if (fr && fr.result !== 0 && fr.result !== null) { this.say(`O Ronin recusou a gravação de ${name} (código ${fr.result}).`); return; }
      }
      const after = await this.fresh(PAN_ENDPOINTS);
      const ok = PAN_ENDPOINTS.every((n) => after[n] === alvo[n]);
      this.say((ok ? "Pronto. " : "ATENÇÃO, o valor lido não bate com o gravado. ")
        + `Limites do pan agora: esquerda ${after[PAN_ENDPOINTS[0]]}°, direita ${after[PAN_ENDPOINTS[1]]}°`
        + (ok && liberar ? " (360° liberado)." : "."));
    });
  }

  // ---------------- ajustes (Controle, Funções, perfil)
  writeChanges(changes) {
    return this._exclusive(async () => {
      if (!this._ready()) return { ok: false };
      for (const [n, val] of Object.entries(changes)) {
        if (!rp.isAllowed(n, val)) { this.say(`${n}=${val} não está na lista permitida. Nada foi gravado.`); return { ok: false }; }
      }
      const before = await this.fresh(rp.PROFILE_PARAMS);
      if (Object.values(before).includes(null)) { this.say("Não consegui ler os valores atuais; nada foi gravado."); return { ok: false }; }
      const bk = saveBackup("ajustes_antes", before);
      this.emit("backup", bk);
      for (const [name, value] of Object.entries(changes)) {
        const fr = await this._writeOne(name, value);
        if (fr && fr.result !== 0 && fr.result !== null) { this.say(`O Ronin recusou ${name}=${value} (código ${fr.result}). Parei aqui.`); break; }
      }
      const after = await this.fresh(rp.PROFILE_PARAMS);
      const wrong = Object.entries(changes).filter(([n, val]) => after[n] !== val).map(([n]) => n);
      const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      const msg = (wrong.length ? `ATENÇÃO: estes valores não confirmaram: ${wrong.join(", ")}. `
        : `Salvo no Ronin às ${hora}: ${Object.keys(changes).length} valor(es) enviados e conferidos. `)
        + `Backup do que havia antes: ${bk.id}`;
      this.say(msg);
      this.emit("todos", null);
      return { ok: !wrong.length, msg };
    });
  }

  motorKill(motoresLigados) {
    return this._exclusive(async () => {
      if (!this._ready()) return;
      const v = await this.fresh(["yaw_90_bias_0", "adaptation_0", "imu_self_cali_status_0"]);
      if (Object.values(v).includes(null)) { this.say("Não consegui ler o estado dos motores; nada foi gravado."); return; }
      if (!motoresLigados && (v["adaptation_0"] === 1 || (v["imu_self_cali_status_0"] >= 1 && v["imu_self_cali_status_0"] <= 100))) {
        this.say("Não desliguei os motores: há Auto Tune ou calibração em andamento (o app oficial também bloqueia).");
        return;
      }
      const alvo = motoresLigados ? 1 : 0;
      await this._writeOne("yaw_90_bias_0", alvo);
      const after = await this.fresh(["yaw_90_bias_0"]);
      this.say(after["yaw_90_bias_0"] === alvo
        ? (motoresLigados ? "Motores LIGADOS." : "Motores DESLIGADOS: eixos soltos.")
        : "O Ronin não confirmou a mudança dos motores.");
    });
  }

  namedValues() {
    const out = {};
    for (const [i, val] of Object.entries(this.values).sort((a, b) => a[0] - b[0])) out[rp.BY_INDEX.get(+i).name] = val;
    return out;
  }
}
