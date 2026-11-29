// Voz Piper: rutas del servidor (sin red: fetch simulado), DSP y reparto en frases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../server/db/client.js";
import { buildContext } from "../server/context.js";
import { createApp } from "../server/app.js";
import { createVoz, MODELOS } from "../server/routes/voz.js";
import { agravar, wav } from "../web/js/piper-dsp.js";
import { frases } from "../web/js/piper.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");

async function servidor(vozPiper) {
  const ctx = await buildContext({ db: createDb({ url: ":memory:" }), env: { OWNER_PASSWORD: "prueba-123" } });
  const server = createServer(createApp({ ...ctx, vozPiper }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "prueba-123" }) });
  const { token } = await login.json();
  const pedir = (p) => fetch(base + "/api/voz" + p, { headers: { authorization: `Bearer ${token}` } });
  // Ruta tal cual (fetch normaliza los ".." antes de enviar).
  const crudo = (p) => new Promise((ok) => request({ port: server.address().port, host: "127.0.0.1", path: p, headers: { authorization: `Bearer ${token}` } }, (res) => { res.resume(); ok(res.statusCode); }).end());
  return { server, base, token, pedir, crudo };
}

test("rutas: solo con sesión, lista cerrada, sha256 verificado y una sola descarga", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jvz-"));
  mkdirSync(join(dir, "motor", "build"), { recursive: true });
  mkdirSync(join(dir, "ort"));
  writeFileSync(join(dir, "motor", "package.json"), '{"version":"1.2.3"}');
  writeFileSync(join(dir, "motor", "secreto"), "no");
  writeFileSync(join(dir, "ort", "package.json"), '{"version":"9.9.9"}');
  writeFileSync(join(dir, "motor", "build", "piper_phonemize.js"), "var createPiperPhonemize = 1;");
  writeFileSync(join(dir, "motor", "build", "piper_phonemize.wasm"), "wasm");
  const bajadas = [];
  const fetchFalso = async (u) => { bajadas.push(u); return new Response(u.endsWith("bueno.onnx") ? "dos" : "alterado"); };
  const voz = createVoz({ env: {}, tmp: join(dir, "tmp"), fetch: fetchFalso, motorDir: join(dir, "motor"), ortDir: join(dir, "ort"), modelos: { "bueno.onnx": sha("dos"), "malo.onnx": sha("tres") } });
  const s = await servidor(voz);
  try {
    for (const p of ["/estado", "/motor/piper_phonemize.js", "/modelos/bueno.onnx"]) assert.equal((await fetch(s.base + "/api/voz" + p)).status, 401, p);
    const cookie = await fetch(s.base + "/api/voz/motor/piper_phonemize.js", { headers: { cookie: `jarvis_sid=${s.token}` } });
    assert.equal(cookie.status, 200);
    assert.match(cookie.headers.get("content-type"), /javascript/);
    assert.match(await cookie.text(), /export default createPiperPhonemize;\n$/);
    const resEstado = await s.pedir("/estado"); // con Authorization y sin cookie: la devuelve para el import() del motor
    assert.match(resEstado.headers.get("set-cookie"), new RegExp(`^jarvis_sid=${encodeURIComponent(s.token)};.*HttpOnly; SameSite=Strict`));
    const estado = await resEstado.json();
    assert.deepEqual([estado.ort, estado.motor, estado.voz.gravedad, estado.voz.velocidad], ["9.9.9", "1.2.3", 2, 1.2]);
    assert.equal(bajadas.length, 0); // el estado no descarga
    const w = await s.pedir("/motor/piper_phonemize.wasm");
    assert.equal(w.headers.get("content-type"), "application/wasm");
    assert.equal((await s.pedir("/motor/piper_phonemize.data")).status, 404); // no está en disco
    assert.equal((await s.pedir("/motor/package.json")).status, 404);
    for (const p of ["/api/voz/motor/..%2Fsecreto", "/api/voz/motor/../secreto", "/api/voz/modelos/..%2F..%2Fpackage.json", "/api/voz/modelos/constructor"]) assert.equal(await s.crudo(p), 404, p);
    const [a, b] = await Promise.all([s.pedir("/modelos/bueno.onnx"), s.pedir("/modelos/bueno.onnx")]);
    assert.deepEqual([await a.text(), await b.text()], ["dos", "dos"]);
    assert.equal(bajadas.length, 1);
    assert.match(bajadas[0], /^https:\/\/huggingface\.co\/rhasspy\/piper-voices\/.*es\/es_ES\/davefx\/medium\/bueno\.onnx$/);
    assert.equal((await s.pedir("/modelos/malo.onnx")).status, 404);
    assert.deepEqual(readdirSync(join(dir, "tmp")), ["bueno.onnx"]); // sin restos de la mala
  } finally { s.server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("rutas: con PIPER_DIR se usa esa carpeta y no se descarga nada", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jvz-"));
  writeFileSync(join(dir, "si.onnx"), "uno");
  writeFileSync(join(dir, "otro.onnx"), "cambiado");
  const voz = createVoz({ env: { PIPER_DIR: dir }, fetch: async () => { throw new Error("no debe bajar"); }, modelos: { "si.onnx": sha("uno"), "otro.onnx": sha("original") } });
  const s = await servidor(voz);
  try {
    assert.equal(await (await s.pedir("/modelos/si.onnx")).text(), "uno");
    assert.equal((await s.pedir("/modelos/otro.onnx")).status, 404);
  } finally { s.server.close(); rmSync(dir, { recursive: true, force: true }); }
  assert.equal(Object.keys(MODELOS).length, 2);
});

test("DSP: la duración es len/vel, el tono baja dos semitonos y la cabecera WAV es correcta", () => {
  const hz = 22050, x = Float32Array.from({ length: hz }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / hz));
  assert.equal(agravar(x, hz, -2, 1).length, x.length);
  assert.equal(agravar(x, hz, -2, 1.2).length, Math.round(x.length / 1.2));
  assert.equal(agravar(x, hz, 0, 1), x);
  const y = agravar(x, hz, -2, 1);
  let cruces = 0;
  for (let i = 2000; i < 20000; i++) if (y[i - 1] < 0 && y[i] >= 0) cruces++;
  const medida = (cruces * hz) / 18000;
  assert.ok(Math.abs(medida - 440 * 2 ** (-2 / 12)) < 6, String(medida));
  const b = new DataView(wav(new Float32Array([0, 0.5, -0.25]), hz));
  const texto = (o) => String.fromCharCode(...[0, 1, 2, 3].map((i) => b.getUint8(o + i)));
  assert.deepEqual([texto(0), texto(8), texto(36)], ["RIFF", "WAVE", "data"]);
  assert.deepEqual([b.byteLength, b.getUint32(24, true), b.getUint16(22, true), b.getUint16(34, true), b.getUint32(40, true)], [50, hz, 1, 16, 6]);
  assert.equal(b.getInt16(46, true), 29000); // normalizado al pico
});

test("frases: corta, junta las cortas, limpia adornos y limita el largo", () => {
  assert.deepEqual(frases("Hola señor. Todos los sistemas están en línea. ¿En qué puedo ayudarle hoy?"), ["Hola señor. Todos los sistemas están en línea.", "¿En qué puedo ayudarle hoy?"]);
  assert.deepEqual(frases("**Listo** 🚀 # vea https://ejemplo.com/a?b=1. Son 3,5 grados a las 10:30."), ["Listo vea . Son 3,5 grados a las 10:30."]);
  const larga = frases("Esta primera frase es muy larga y tiene una coma por la mitad, después sigue un buen rato más hasta pasar de ochenta.");
  assert.equal(larga.length, 2);
  assert.ok(larga[0].endsWith(","));
  assert.ok(frases("palabra ".repeat(1000)).join(" ").length <= 1500);
  assert.deepEqual(frases("🙂 ***"), []);
});
