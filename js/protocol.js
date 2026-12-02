// Protocolo Bluetooth do DJI Ronin 1, reconstruído a partir do app oficial
// "DJI Ronin Assistant" 1.2.0 (pacote com.dji.gimbal). Versão web do ronin1_protocol.py.
//
// Quadro (little-endian):
//   55 AA 55 AA | [0..1] comprimento | [2] versão | [3..4] sequência | [5..6] comando
//   [7..8] flags | [9] criptografia | [10..25] zeros | [26..] corpo | 00 00 | CRC16
// O CRC16 (polinômio 0x8408) cobre do byte 0 até o fim do corpo, semente 25 no Ronin 1.
import { PARAMS } from "./params.js";

export const SERVICE_PREFIX = "000055f1";
export const NOTIFY_PREFIX = "000033f1";
export const WRITE_PREFIX = "000033f0";
export const BASE_UUID = (prefix) => `${prefix}-0000-1000-8000-00805f9b34fb`;

export const MAGIC = [0x55, 0xaa, 0x55, 0xaa];
export const CRC_KEYS = { "Ronin": 25, "Ronin-M": 21, "Ronin-MX": 32 };
export const DEFAULT_KEY = 25;

export const CMD_PARAM_REQUEST = 41474;
export const CMD_PARAM_REQUEST_ACK = 41475;
export const CMD_PARAM_WRITE = 41476;
export const CMD_PARAM_WRITE_ACK = 41477;
export const CMD_PARAM_RESET = 41478;
export const CMD_AUTO_REPLY = 41481;
export const CMD_DEVICE_INFO = 704;
export const CMD_DEVICE_INFO_ACK = 705;

const READ_ONLY_COMMANDS = new Set([CMD_PARAM_REQUEST, CMD_DEVICE_INFO]);

export const COMMAND_NAMES = {
  [CMD_PARAM_REQUEST]: "ler parâmetros", [CMD_PARAM_REQUEST_ACK]: "resposta leitura",
  [CMD_PARAM_WRITE]: "GRAVAR parâmetros", [CMD_PARAM_WRITE_ACK]: "resposta gravação",
  [CMD_PARAM_RESET]: "RESTAURAR padrões", 41479: "resposta reset",
  [CMD_AUTO_REPLY]: "envio automático", [CMD_DEVICE_INFO]: "pedir info",
  [CMD_DEVICE_INFO_ACK]: "info do aparelho",
};

const HEADER_LEN = 26;
const TRAILER_LEN = 4;
const MAX_BODY_RESPONSE = 200;
// O Ronin 1 (firmware 0.0.0.8) responde no máximo 25 parâmetros por pedido e ignora o resto
// do lote sem avisar. Usamos 20 para ter folga.
export const MAX_PARAMS_PER_REQUEST = 20;

// ------------------------------------------------------------------ parâmetros
export const BY_INDEX = new Map();
export const BY_NAME = new Map();
for (const [index, kind, size, attribute, min, max, def, name] of PARAMS) {
  const p = { index, kind, size, attribute, min, max, default: def, name, writable: !!(attribute & 1) };
  BY_INDEX.set(index, p);
  BY_NAME.set(name, p);
}
export const idx = (name) => {
  const p = BY_NAME.get(name);
  if (!p) throw new Error(`Parâmetro desconhecido: ${name}`);
  return p.index;
};

function decode(p, bytes, off) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, p.size);
  if (p.kind === 8) return dv.getFloat32(0, true);
  const signed = p.kind === 4 || p.kind === 5;
  if (p.size === 1) return signed ? dv.getInt8(0) : dv.getUint8(0);
  if (p.size === 2) return signed ? dv.getInt16(0, true) : dv.getUint16(0, true);
  if (p.size === 4) return signed ? dv.getInt32(0, true) : dv.getUint32(0, true);
  return null;
}

function encodeInt(value, size) {
  const out = new Uint8Array(size);
  let v = BigInt.asUintN(size * 8, BigInt(Math.trunc(value)));
  for (let i = 0; i < size; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

// ------------------------------------------------------------------ CRC16
const T = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x8408 : c >>> 1;
    t[i] = c;
  }
  return t;
})();

export function crc16(data, key) {
  let c = key;
  for (const b of data) c = T[(c ^ b) & 0xff] ^ (c >>> 8);
  return c & 0xffff;
}

// ------------------------------------------------------------------ montar
function frame(cmdId, seq, body, key) {
  const length = HEADER_LEN + body.length + TRAILER_LEN;
  const payload = new Uint8Array(HEADER_LEN + body.length);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, length, true);
  dv.setUint8(2, 0);
  dv.setUint16(3, seq & 0xffff, true);
  dv.setUint16(5, cmdId, true);
  dv.setUint16(7, 0, true);
  dv.setUint8(9, 0);
  payload.set(body, HEADER_LEN);
  const c = crc16(payload, key);
  const out = new Uint8Array(4 + payload.length + 4);
  out.set(MAGIC, 0);
  out.set(payload, 4);
  out[out.length - 2] = c & 0xff;
  out[out.length - 1] = c >>> 8;
  return out;
}

export function buildFrame(cmdId, seq, body = new Uint8Array(), key = DEFAULT_KEY) {
  if (!READ_ONLY_COMMANDS.has(cmdId)) {
    throw new Error(`Comando ${cmdId} bloqueado: use buildParamWrite (lista permitida).`);
  }
  return frame(cmdId, seq, body, key);
}

export function buildParamRequest(seq, indexes, key = DEFAULT_KEY) {
  const body = new Uint8Array(indexes.length * 2);
  indexes.forEach((i, k) => { body[k * 2] = i & 0xff; body[k * 2 + 1] = i >>> 8; });
  return buildFrame(CMD_PARAM_REQUEST, seq, body, key);
}

export const buildDeviceInfoRequest = (seq, key = DEFAULT_KEY) =>
  buildFrame(CMD_DEVICE_INFO, seq, new Uint8Array(), key);

export function batchIndexes(indexes) {
  const batches = [];
  let cur = [], size = 0;
  for (const i of indexes) {
    const s = 2 + BY_INDEX.get(i).size;
    if (cur.length && (size + s > MAX_BODY_RESPONSE || cur.length >= MAX_PARAMS_PER_REQUEST)) {
      batches.push(cur); cur = []; size = 0;
    }
    cur.push(i); size += s;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

export function chunks(bytes, size = 20) {
  const out = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

// ------------------------------------------------------------------ lista de gravações
// Únicas gravações que a ferramenta consegue montar. Qualquer outro parâmetro ou valor é
// recusado aqui, antes de chegar ao Bluetooth.
const range = (a, b) => { const s = new Set(); for (let i = a; i <= b; i++) s.add(i); return s; };

export const ALLOWED_WRITES = {
  "adaptation_0": new Set([1]),              // Auto Tune Stability
  "imu_self_cali_status_0": new Set([101]),  // Calibrate System (IMU)
  // Limites do pan (EndpointObserver). Com os dois em 0 o pan gira 360°.
  "pan_endpoint[LIMIT_PAN_LEFT]_0": range(0, 179),
  "pan_endpoint[LIMIT_PAN_RIGHT]_0": range(0, 179),
};

// Sensibilidade do controle (telas Window/Expo/Smoothing/Settings do app oficial).
// remote_* = controle remoto; onboard_* = thumb controller da alça.
export const CONTROL_PARAMS = {
  "Zona morta do stick (deadband)": ["remote_pan_window_0", "remote_tilt_window_0",
    "onboard_pan_window_0", "onboard_tilt_window_0"],
  "Velocidade máxima do stick (maximum speed)": ["remote_pan_expo_0", "remote_tilt_expo_0",
    "onboard_pan_expo_0", "onboard_tilt_expo_0"],
  "Smoothing do stick (freio ao soltar)": ["remote_pan_smoothing_0", "remote_tilt_smoothing_0",
    "onboard_pan_smoothing_0", "onboard_tilt_smoothing_0"],
  "Chave Function: velocidade do SmoothTrack": ["pan", "tilt", "roll"].flatMap((ax) =>
    ["SLOW", "NORMAL", "FAST"].map((m) => `${ax}_speed_from_remote[${m}]_0`)),
};

// Liga/desliga: [parâmetro, rótulo, valor ligado, valor desligado].
export const TOGGLES = [
  ["smooth_track_on[PAN]_0", "SmoothTrack no pan (o pan segue o seu movimento)", 1, 0],
  ["smooth_track_on[TILT]_0", "SmoothTrack no tilt", 1, 0],
  ["smooth_track_on[ROLL]_0", "SmoothTrack no roll", 1, 0],
  ["roll_control_off_0", "Roll controlável pelo controle remoto", 0, 1],
  ["silence_mode_0", "Modo silencioso", 1, 0],
  ["sleep_recover_0", "Auto sleep", 1, 0],
  ["fast_follow_0", "Fast follow", 1, 0],
  ["camera_base_invert_0", "Base da câmera invertida", 1, 0],
  ["motor_status_0", "Briefcase mode", 0, 1],
];

const AXES3 = ["TILT", "ROLL", "PAN"];
export const PROFILE_PARAMS = [
  ...["axis_stiffness", "axis_trim", "strength", "outfilter", "anticipatory_para"]
    .flatMap((k) => AXES3.map((ax) => `${k}[${ax}]_0`)),
  "pan_speed_0", "pan_window_0", "pan_acceleration_0", "tilt_speed_0", "tilt_window_0",
  "tilt_acceleration_0", "roll_speed_0", "roll_window_0", "roll_acceleration_0",
  "pan_endpoint[LIMIT_PAN_LEFT]_0", "pan_endpoint[LIMIT_PAN_RIGHT]_0",
  "tilt_endpoint[LIMIT_TILT_UP]_0", "tilt_endpoint[LIMIT_TILT_DOWN]_0",
  ...Object.values(CONTROL_PARAMS).flat(),
  ...TOGGLES.map((t) => t[0]),
  "ctrl_priority_0",
];
for (const n of PROFILE_PARAMS) {
  const p = BY_NAME.get(n);
  ALLOWED_WRITES[n] = range(Math.trunc(p.min), Math.trunc(p.max));
}
// Motor Kill: 1 = motores ligados, 0 = desligados (eixos soltos).
ALLOWED_WRITES["yaw_90_bias_0"] = new Set([0, 1]);
Object.freeze(ALLOWED_WRITES);

export const isAllowed = (name, value) =>
  Number.isInteger(value) && !!ALLOWED_WRITES[name] && ALLOWED_WRITES[name].has(value);

/** Este firmware devolve 255/-1 para recursos que não tem; esses não entram em perfis. */
export function validValue(name, value) {
  const p = BY_NAME.get(name);
  return value !== null && value !== undefined && p.min <= value && value <= p.max;
}

export function buildParamWrite(seq, name, value, key = DEFAULT_KEY) {
  if (!isAllowed(name, value)) {
    throw new Error(`Gravação ${name}=${value} bloqueada: não está na lista permitida.`);
  }
  const p = BY_NAME.get(name);
  const body = new Uint8Array(2 + p.size);
  body[0] = p.index & 0xff; body[1] = p.index >>> 8;
  body.set(encodeInt(value, p.size), 2);
  return frame(CMD_PARAM_WRITE, seq, body, key);
}

// ------------------------------------------------------------------ ler
function parseValues(data) {
  const out = {};
  let i = 0;
  while (i + 2 <= data.length) {
    const index = data[i] | (data[i + 1] << 8);
    const p = BY_INDEX.get(index);
    if (!p || i + 2 + p.size > data.length) break;
    out[index] = decode(p, data, i + 2);
    i += 2 + p.size;
  }
  return out;
}

export function parseDeviceInfo(body) {
  if (!body || body.length !== 16) return null;
  const b = body;
  const h = (x) => x.toString(16).toUpperCase().padStart(2, "0");
  return `firmware ${b[15]}.${b[14]}.${b[13]}.${b[12]} | versão 2: ${b[11]}.${b[10]}.${b[9]}.${b[8]}`
    + ` | versão 3: ${b[7]}.${b[6]}.${b[5]}.${b[4]} | código ${h(b[3])}${h(b[2])}${h(b[1])}${h(b[0])}`;
}

/** payload = bytes depois da marca 55 AA 55 AA. */
export function parseFrame(payload, keys = [DEFAULT_KEY, 21, 32]) {
  if (payload.length < HEADER_LEN + TRAILER_LEN) return null;
  const length = payload[0] | (payload[1] << 8);
  if (length !== payload.length) return null;
  const data = payload.subarray(0, payload.length - 4);
  const crc = payload[payload.length - 2] | (payload[payload.length - 1] << 8);
  const key = keys.find((k) => crc16(data, k) === crc);
  if (key === undefined) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.length);
  const seq = dv.getUint16(3, true), cmdId = dv.getUint16(5, true), flags = dv.getUint16(7, true);
  const body = data.subarray(HEADER_LEN);
  const fr = { key, seq, cmdId, flags, body, values: {}, result: null, info: null,
    name: COMMAND_NAMES[cmdId] || `comando ${cmdId}` };
  if ([CMD_PARAM_REQUEST_ACK, CMD_PARAM_WRITE_ACK, CMD_AUTO_REPLY].includes(cmdId) && body.length) {
    fr.result = body[0];
    fr.values = parseValues(body.subarray(1));
  } else if (cmdId === CMD_DEVICE_INFO_ACK) {
    fr.result = body.length ? body[0] : null;
    fr.info = parseDeviceInfo(body.subarray(1)) || parseDeviceInfo(body);
  }
  return fr;
}

/** Junta os pedaços que chegam por Bluetooth e devolve quadros completos. */
export class StreamParser {
  constructor() { this.buf = new Uint8Array(0); this.discarded = 0; }

  _find() {
    const b = this.buf;
    for (let i = 0; i + 3 < b.length; i++) {
      if (b[i] === 0x55 && b[i + 1] === 0xaa && b[i + 2] === 0x55 && b[i + 3] === 0xaa) return i;
    }
    return -1;
  }

  feed(data) {
    const n = new Uint8Array(this.buf.length + data.length);
    n.set(this.buf); n.set(data, this.buf.length);
    this.buf = n;
    const frames = [];
    for (;;) {
      const start = this._find();
      if (start < 0) {
        const keep = Math.min(3, this.buf.length);  // pode ser o começo de uma marca cortada
        this.discarded += this.buf.length - keep;
        this.buf = this.buf.slice(this.buf.length - keep);
        break;
      }
      if (start) { this.discarded += start; this.buf = this.buf.slice(start); }
      if (this.buf.length < 6) break;
      const length = this.buf[4] | (this.buf[5] << 8);
      if (length < HEADER_LEN + TRAILER_LEN || length > 1024) {
        this.discarded += 1; this.buf = this.buf.slice(1); continue;
      }
      if (this.buf.length < 4 + length) break;
      const fr = parseFrame(this.buf.slice(4, 4 + length));
      if (fr) { frames.push(fr); this.buf = this.buf.slice(4 + length); }
      else { this.discarded += 1; this.buf = this.buf.slice(1); }
    }
    return frames;
  }
}

// ------------------------------------------------------------------ interpretação
export const LIVE = ["system_motor_atti[TILT]_0", "system_motor_atti[ROLL]_0", "system_motor_atti[PAN]_0",
  "system_motor_output[TILT]_0", "system_motor_output[ROLL]_0", "system_motor_output[PAN]_0",
  "system_temp_0", "system_voltage_0", "motor_status_0", "yaw_90_bias_0",
  "imu_self_cali_status_0", "adaptation_0", "imu_balance_check_flag_0",
  "imu_pitch_balance_state_0", "imu_roll_balance_state_0", "capacity_percentage_0",
  "runtime_day_0", "runtime_hour_0", "runtime_minute_0", "runtime_second_0"];

export const BALANCE = { 0: "Excelente", 1: "Bom", 2: "Ruim", 3: "não testado" };

export function calibrationText(v) {
  if (v === null || v === undefined) return "—";
  if (v === 0) return "parado (0)";
  if (v >= 1 && v <= 100) return `calibrando… ${v}%`;
  return { 101: "concluída (101)", 102: "falhou ou foi interrompida (102)" }[v] || String(v);
}

export function autotuneText(v) {
  if (v === null || v === undefined) return "—";
  return { 0: "parado (0)", 1: "Auto Tune em andamento (1)", 6: "calibração de centro (6)",
    101: "Auto Tune concluído (101)" }[v] || String(v);
}

/** Esforço do motor: faixa −5000…5000. Perto de 0 = bem balanceado. Regra prática inicial. */
export function effortLevel(value) {
  if (value === null || value === undefined) return ["—", "gray"];
  const pct = Math.abs(value) / 5000 * 100;
  if (pct < 10) return [`${pct.toFixed(0)}% — ok`, "ok"];
  if (pct < 30) return [`${pct.toFixed(0)}% — atenção`, "warn"];
  return [`${pct.toFixed(0)}% — rebalancear`, "bad"];
}

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
