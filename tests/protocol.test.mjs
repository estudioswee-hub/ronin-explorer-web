// Testes do protocolo (mesmos casos do tests/test_protocol.py da versão Python).
// Rodar com:  node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import * as rp from "../js/protocol.js";

// Gerado pelo código Java do app original (CMD.getCmd + CRC16Checker),
// seq=7, chave 25, leitura dos índices 57, 58, 59, 53.
const JAVA_REFERENCE = "55aa55aa260000070002a2000000000000000000000000000000000000"
  + "0039003a003b00350000007290";

function makeResponse(seq, values, cmd = rp.CMD_PARAM_REQUEST_ACK, key = 25) {
  const body = [0];
  for (const [i, raw] of values) body.push(i & 0xff, i >> 8, ...raw);
  const length = 26 + body.length + 4;
  const data = new Uint8Array(26 + body.length);
  const dv = new DataView(data.buffer);
  dv.setUint16(0, length, true); dv.setUint16(3, seq, true); dv.setUint16(5, cmd, true);
  data.set(body, 26);
  const c = rp.crc16(data, key);
  return Uint8Array.from([...rp.MAGIC, ...data, 0, 0, c & 0xff, c >> 8]);
}
const f32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return [...b]; };
const s16 = (v) => { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v, true); return [...b]; };
const bodyOf = (fr) => [...fr.slice(4 + 26, -4)];

test("igual ao app original", () => {
  assert.equal(rp.toHex(rp.buildParamRequest(7, [57, 58, 59, 53], 25)), JAVA_REFERENCE);
});

test("comandos de gravação e reset bloqueados no buildFrame", () => {
  for (const cmd of [rp.CMD_PARAM_WRITE, rp.CMD_PARAM_RESET]) {
    assert.throws(() => rp.buildFrame(cmd, 1, new Uint8Array([0])));
  }
});

test("resposta fragmentada", () => {
  const raw = makeResponse(12, [[57, f32(12.5)], [53, s16(-1234)], [99, [101]]]);
  const parser = new rp.StreamParser();
  const stream = Uint8Array.from([1, 2, ...raw]);
  const frames = [];
  for (let i = 0; i < stream.length; i += 20) frames.push(...parser.feed(stream.slice(i, i + 20)));
  assert.equal(frames.length, 1);
  const fr = frames[0];
  assert.equal(fr.seq, 12); assert.equal(fr.key, 25);
  assert.ok(Math.abs(fr.values[57] - 12.5) < 1e-6);
  assert.equal(fr.values[53], -1234); assert.equal(fr.values[99], 101);
  assert.match(rp.calibrationText(fr.values[99]), /^concluída/);
});

test("detecta a chave do Ronin-M", () => {
  const fr = new rp.StreamParser().feed(makeResponse(3, [[32, [1]]], rp.CMD_PARAM_REQUEST_ACK, 21))[0];
  assert.equal(fr.key, 21); assert.equal(fr.values[32], 1);
});

test("lotes cabem no limite e têm no máximo 20 parâmetros", () => {
  const all = [...rp.BY_INDEX.keys()].sort((a, b) => a - b);
  for (const b of rp.batchIndexes(all)) {
    assert.ok(31 + b.reduce((s, i) => s + 2 + rp.BY_INDEX.get(i).size, 0) <= 255);
    assert.ok(b.length <= rp.MAX_PARAMS_PER_REQUEST);
  }
  assert.equal(rp.BY_INDEX.size, 135);
});

test("só gravações permitidas", () => {
  const fr = rp.buildParamWrite(5, "adaptation_0", 1);
  assert.deepEqual(bodyOf(fr), [33, 0, 1]);
  assert.equal(rp.parseFrame(fr.slice(4)).cmdId, rp.CMD_PARAM_WRITE);
  assert.deepEqual(bodyOf(rp.buildParamWrite(6, "imu_self_cali_status_0", 101)), [99, 0, 101]);
  assert.deepEqual(bodyOf(rp.buildParamWrite(7, "pan_endpoint[LIMIT_PAN_LEFT]_0", 0)), [14, 0, 0]);
  assert.deepEqual(bodyOf(rp.buildParamWrite(8, "pan_endpoint[LIMIT_PAN_RIGHT]_0", 90)), [15, 0, 90]);
  for (const [name, value] of [["adaptation_0", 6], ["yaw_90_bias_0", 2], ["axis_stiffness[TILT]_0", 150],
    ["imu_self_cali_status_0", 0], ["pan_endpoint[LIMIT_PAN_LEFT]_0", 200],
    ["tilt_endpoint[LIMIT_TILT_UP]_0", 99], ["fix_send[0].send_frequency_0", 3],
    ["assistant_connected_0", 1], ["ctrl_channel[0]_0", 0], ["adaptation_0", 1.5]]) {
    assert.throws(() => rp.buildParamWrite(1, name, value), undefined, `${name}=${value}`);
  }
});

test("gravações do controle", () => {
  assert.deepEqual(bodyOf(rp.buildParamWrite(1, "remote_pan_expo_0", 75)), [37, 0, 75]);
  assert.deepEqual(bodyOf(rp.buildParamWrite(2, "pan_speed_from_remote[NORMAL]_0", 35)), [30, 0, 35]);
  for (const [name, value] of [["remote_pan_smoothing_0", 31], ["remote_pan_expo_0", 101],
    ["ctrl_channel[6]_0", 0], ["system_temp_0", 1]]) {
    assert.throws(() => rp.buildParamWrite(1, name, value));
  }
});

test("lista permitida não pode ser alterada em tempo de execução", () => {
  assert.throws(() => { "use strict"; rp.ALLOWED_WRITES["system_temp_0"] = new Set([1]); });
  assert.throws(() => rp.buildParamWrite(1, "system_temp_0", 1));
});

test("decodifica a captura real (info do aparelho)", () => {
  // Trechos reais de capturas/ronin_20261201_212532.jsonl (resposta 705).
  const parts = ["55aa55aa2f00280000c102000000000000000000",
    "000000000000000000000066f0ab130001000203", "030001030000000000fb35"];
  const p = new rp.StreamParser();
  const frames = parts.flatMap((h) => p.feed(Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)))));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].cmdId, 705);
  assert.equal(frames[0].info, "firmware 0.0.0.3 | versão 2: 1.0.3.3 | versão 3: 2.0.1.0 | código 13ABF066");
});

test("gravações iguais às enviadas pela versão Windows (capturas reais)", () => {
  // capturas/ronin_20261201_214533.jsonl e ronin_20261201_220804.jsonl: o Ronin confirmou (41477).
  assert.equal(rp.toHex(rp.buildParamWrite(0x55, "remote_pan_smoothing_0", 0)),
    "55aa55aa210000550004a2000000000000000000000000000000000000002b00000000ba63");
  assert.equal(rp.toHex(rp.buildParamWrite(0xc1, "pan_endpoint[LIMIT_PAN_LEFT]_0", 90)),
    "55aa55aa210000c10004a2000000000000000000000000000000000000000e005a000069ba");
  assert.equal(rp.toHex(rp.buildParamWrite(0xc2, "pan_endpoint[LIMIT_PAN_RIGHT]_0", 90)),
    "55aa55aa210000c20004a2000000000000000000000000000000000000000f005a000054bf");
});
