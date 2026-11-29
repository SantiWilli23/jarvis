// Escucha permanente de /m: estados y tiempos, WAV, frase de activación y rutas de wasm/modelos (sin red).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMaquina, wav16, quitarFrase, leerOrden, transcribirConPlazo } from "../web/js/wake/maquina.js";
import { transcribe } from "../web/js/api.js";
import { anotar, registro } from "../web/js/wake/diag.js";
import { createDb } from "../server/db/client.js";
import { buildContext } from "../server/context.js";
import { createApp } from "../server/app.js";
import { createWake } from "../server/routes/wake.js";
import { clock } from "./helpers.js";

const VOZ = new Float32Array(1280).fill(3000), CALLADO = new Float32Array(1280).fill(10);

const nivel = (n) => new Float32Array(1280).fill(n);

function montar(ruido = CALLADO, calentar = 800) {
  const now = clock(), ordenes = [], cierres = [], sinVoz = [];
  const m = createMaquina({ now, alOrden: (a) => ordenes.push(a), alSinVoz: () => sinVoz.push(now()), alCierre: (motivo, d) => cierres.push({ motivo, ...d }) });
  const dar = (bloque, ms) => { for (let t = 0; t < ms; t += 80) { now.advance(80); m.audio(bloque); } };
  // ms de audio hasta que se envía (o el tope)
  const hastaEnviar = (bloque, tope = 5000) => { const n = ordenes.length; let ms = 0; while (ordenes.length === n && ms < tope) { dar(bloque, 80); ms += 80; } return ms; };
  m.encender();
  dar(ruido, calentar);
  return { m, dar, now, ordenes, cierres, sinVoz, hastaEnviar };
}

test("orden: se corta tras 1,5 s de silencio, incluye unos 300 ms previos y recorta el silencio final", () => {
  const { m, dar, ordenes } = montar();
  m.activada();
  dar(VOZ, 1600);
  dar(CALLADO, 1400);
  assert.equal(m.estado(), "orden");
  dar(CALLADO, 200);
  assert.equal(m.estado(), "procesando");
  assert.equal(ordenes.length, 1);
  assert.equal(ordenes[0][0], 10);                       // el previo
  assert.ok(ordenes[0].indexOf(3000) >= 4800 && ordenes[0].indexOf(3000) <= 6400);
  const cola = ordenes[0].length - 1 - ordenes[0].lastIndexOf(3000);
  assert.equal(cola, 6 * 1280);                          // unos 480 ms tras la última voz, no los 1,5 s
});

test("sin voz en 6 s avisa, no envía y vuelve a esperar", () => {
  const { m, dar, ordenes, sinVoz } = montar();
  m.activada();
  dar(CALLADO, 5900);
  assert.equal(m.estado(), "orden");
  dar(CALLADO, 200);
  assert.equal(sinVoz.length, 1);
  assert.equal(m.estado(), "procesando");               // micrófono libre mientras se avisa
  m.ocupado(false);
  assert.equal(m.estado(), "esperando");
  assert.equal(ordenes.length, 0);
});

test("tope de 15 s: envía", () => {
  const { m, dar, ordenes, cierres } = montar();
  m.activada();
  dar(VOZ, 14900);
  assert.equal(m.estado(), "orden");
  dar(VOZ, 200);
  assert.equal(ordenes.length, 1);
  assert.equal(cierres[0].motivo, "maximo");
});

test("ruido que sube de 5 a 300 tras hablar: envía en menos de 2 s", () => {
  const { m, dar, hastaEnviar } = montar(nivel(5), 3000);
  m.activada(); dar(VOZ, 1600);
  assert.ok(hastaEnviar(nivel(300)) < 2000);
});

test("ruido de 500 con 3 s de calentamiento: envía en menos de 2 s", () => {
  const { m, dar, hastaEnviar } = montar(nivel(500), 3000);
  m.activada(); dar(VOZ, 1600);
  assert.ok(hastaEnviar(nivel(500)) < 2000);
});

test("ruido de 1200 durante 30 s y voz de 3000: se detecta y envía", () => {
  const { m, dar, hastaEnviar, sinVoz } = montar(nivel(1200), 30000);
  m.activada(); dar(nivel(1200), 800); dar(VOZ, 1200);
  assert.ok(hastaEnviar(nivel(1200)) < 2000);
  assert.equal(sinVoz.length, 0);
});

test("una pausa de 1 s no corta", () => {
  const { m, dar, ordenes } = montar();
  m.activada(); dar(VOZ, 800); dar(CALLADO, 1000); dar(VOZ, 800);
  assert.equal(m.estado(), "orden");
  assert.equal(ordenes.length, 0);
});

test("orden dicha enseguida tras una detección rápida no se descarta", () => {
  const { m, dar, hastaEnviar, sinVoz } = montar();
  m.activada(); dar(VOZ, 480);
  assert.ok(hastaEnviar(CALLADO) < 2000);
  assert.equal(sinVoz.length, 0);
});

test("micrófono muerto a mitad de orden: con voz envía; sin voz pausa", () => {
  const a = montar();
  a.m.activada(); a.dar(VOZ, 800);
  assert.equal(a.m.microfonoPerdido(), true);
  assert.equal(a.ordenes.length, 1);
  const b = montar();
  b.m.activada();
  assert.equal(b.m.microfonoPerdido(), false);
  assert.equal(b.m.estado(), "pausada");
  assert.equal(b.ordenes.length, 0);
});

test("solo la frase pasa a seguimiento para decir el pedido", () => {
  assert.equal(leerOrden("Hey Jarvis.").tipo, "frase");
  assert.equal(leerOrden("  ").tipo, "nada");
  assert.deepEqual(leerOrden("Jarvis, la hora"), { tipo: "orden", orden: "la hora" });
  const { m, dar, hastaEnviar, ordenes } = montar();
  m.activada(); dar(VOZ, 800); hastaEnviar(CALLADO);
  m.terminada(true); m.ocupado(false);
  assert.equal(m.estado(), "seguimiento");
  dar(CALLADO, 800); dar(VOZ, 800); hastaEnviar(CALLADO);
  assert.equal(ordenes.length, 2);
});

test("procesando vence a los 60 s; mientras habla tiene hasta 180 s", () => {
  const a = montar();
  a.m.activada(); a.dar(VOZ, 800); a.hastaEnviar(CALLADO);
  a.now.advance(59000);
  assert.equal(a.m.ocupado(true), undefined);
  a.now.advance(1000);
  assert.equal(a.m.ocupado(true), "vencida");
  assert.equal(a.m.estado(), "esperando");
  const b = montar();
  b.m.activada(); b.dar(VOZ, 800); b.hastaEnviar(CALLADO);
  for (let i = 0; i < 17; i++) { b.now.advance(10000); assert.equal(b.m.ocupado(true, true), undefined); }
  b.now.advance(10000);
  assert.equal(b.m.ocupado(true, true), "vencida");
});

test("transcripción colgada: a los 20 s aborta el fetch y falla", async () => {
  const antes = globalThis.fetch;
  let senal, vencer, plazo;
  globalThis.fetch = (_u, o) => new Promise((_, mal) => { senal = o.signal; o.signal.addEventListener("abort", () => mal(new Error("abortado"))); });
  try {
    const p = transcribirConPlazo(transcribe, new Blob(["x"], { type: "audio/wav" }), { poner: (f, ms) => { vencer = f; plazo = ms; return 1; }, quitar: () => {} });
    assert.equal(plazo, 20000);
    vencer();
    await assert.rejects(p, { name: "TimeoutError" });
    assert.equal(senal.aborted, true);
  } finally { globalThis.fetch = antes; }
});

test("diagnóstico: circular de 60 y sin frases", () => {
  for (let i = 0; i < 70; i++) anotar("prueba", { n: i, texto: "esto es una frase privada", estado: "ok" });
  const lineas = registro().split("\n");
  assert.equal(lineas.length, 60);
  assert.match(lineas.at(-1), /prueba n=69 estado=ok$/);
  assert.ok(!registro().includes("privada"));
});

test("tras responder: 8 s para seguir, solo cuando la app quede libre", () => {
  const { m, dar, ordenes } = montar();
  m.activada(); dar(VOZ, 800); dar(CALLADO, 3100);
  m.ocupado(true); dar(VOZ, 800);                        // pensando o hablando: no escucha
  m.terminada(true); m.ocupado(true);
  assert.equal(m.estado(), "procesando");
  m.ocupado(false);
  assert.equal(m.estado(), "seguimiento");
  dar(CALLADO, 7900);
  assert.equal(m.estado(), "seguimiento");
  dar(CALLADO, 200);
  assert.equal(m.estado(), "esperando");
  m.activada(); dar(VOZ, 800); dar(CALLADO, 3100);
  m.terminada(true); m.ocupado(false);
  dar(CALLADO, 2000); dar(VOZ, 400);                     // sigue sin repetir "Hey Jarvis"
  assert.equal(m.estado(), "orden");
  dar(CALLADO, 3100);
  assert.equal(ordenes.length, 3);
});

test("ocupada, pausada y apagada descartan lo grabado", () => {
  const { m, dar, ordenes } = montar();
  m.activada(); dar(VOZ, 800); m.ocupado(true);
  assert.equal(m.estado(), "ocupada");
  m.ocupado(false);
  assert.equal(m.estado(), "esperando");
  m.activada(); dar(VOZ, 800); m.pausar(); dar(CALLADO, 5000);
  assert.equal(m.estado(), "pausada");
  m.reanudar(); m.apagar(); m.activada(); dar(VOZ, 800);
  assert.equal(m.estado(), "apagada");
  assert.equal(ordenes.length, 0);
});

test("WAV 16 kHz y frase de activación fuera del texto", () => {
  const w = new DataView(wav16(new Float32Array([0, 40000, -40000])));
  assert.equal(w.byteLength, 50);
  assert.equal(w.getUint32(24, true), 16000);
  assert.equal(w.getInt16(46, true), 32767);
  assert.equal(w.getInt16(48, true), -32768);
  assert.equal(quitarFrase("Hey Jarvis, ¿qué hora es?"), "¿qué hora es?");
  assert.equal(quitarFrase("Jarvis pon música"), "pon música");
  assert.equal(quitarFrase("Hey, Jarvis."), "");
  assert.equal(quitarFrase("dile a Jarvis que no"), "dile a Jarvis que no");
});

test("rutas: wasm público, modelos solo con sesión y con sha256 correcto; descarga una vez", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jw-"));
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  mkdirSync(join(dir, "ort", "dist"), { recursive: true });
  writeFileSync(join(dir, "ort", "package.json"), '{"version":"9.9.9"}');
  writeFileSync(join(dir, "ort", "dist", "ort-wasm-simd-threaded.wasm"), "wasm");
  writeFileSync(join(dir, "ort", "dist", "ort.wasm.bundle.min.mjs"), "export const a = 1;");
  writeFileSync(join(dir, "local.onnx"), "uno");
  const bajadas = [];
  const fetchFalso = async (u) => { bajadas.push(u); return new Response(u.endsWith("remoto.onnx") ? "dos" : "alterado"); };
  const wake = createWake({ env: { ORT_DIR: join(dir, "ort"), WAKE_MODELS_DIR: dir }, tmp: join(dir, "tmp"), fetch: fetchFalso, modelos: { "local.onnx": sha("uno"), "remoto.onnx": sha("dos"), "malo.onnx": sha("tres") } });
  const ctx = await buildContext({ db: createDb({ url: ":memory:" }), env: { OWNER_PASSWORD: "prueba-123" } });
  const server = createServer(createApp({ ...ctx, wake }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const wasm = await fetch(base + "/vendor/ort/ort.wasm");
    assert.equal(wasm.headers.get("content-type"), "application/wasm");
    assert.equal(await wasm.text(), "wasm");
    assert.equal((await fetch(base + "/vendor/ort/ort.mjs")).status, 200);
    assert.equal((await fetch(base + "/vendor/ort/otro")).status, 404);
    assert.equal(await (await fetch(base + "/js/wake/detector.js")).text(), readFileSync(new URL("../desktop/wake/detector.js", import.meta.url), "utf8"));
    assert.equal((await fetch(base + "/api/wake/modelos/local.onnx")).status, 401);
    const login = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "prueba-123" }) });
    const { token } = await login.json();
    const pedir = (p) => fetch(base + "/api/wake" + p, { headers: { authorization: `Bearer ${token}` } });
    const estado = await (await pedir("/estado")).json();
    assert.equal(estado.ort, "9.9.9");
    assert.deepEqual(estado.faltan, ["malo.onnx"]);
    assert.equal(await (await pedir("/modelos/local.onnx")).text(), "uno");
    assert.equal(await (await pedir("/modelos/remoto.onnx")).text(), "dos");
    assert.equal((await pedir("/modelos/malo.onnx")).status, 404);
    assert.equal((await pedir("/modelos/package.json")).status, 404);
    assert.equal(bajadas.filter((u) => u.endsWith("remoto.onnx")).length, 1);
    assert.ok(!bajadas.some((u) => u.endsWith("local.onnx")));
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});
