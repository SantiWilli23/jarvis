// Voz del cliente (sin navegador): cola de partes, respaldo del navegador y corte.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

let pedidos, sonado, leido, respuestas, voces, callado;
const tic = () => new Promise((r) => setTimeout(r, 5));
globalThis.window = {
  speechSynthesis: {
    getVoices: () => voces,
    speak: (u) => { leido.push({ texto: u.text, voz: u.voice?.name }); setImmediate(() => u.onend()); },
    cancel: () => {},
  },
};
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.Audio = class {
  play() { if (!this.src.startsWith("data:")) { sonado.push(this.src); if (!callado) setImmediate(() => this.onended?.()); } return Promise.resolve(); }
  pause() {}
};
globalThis.fetch = async (url, o = {}) => {
  pedidos.push({ url, metodo: o.method || "GET", signal: o.signal });
  const estado = respuestas[url] ?? 200;
  return { status: estado, blob: async () => new Blob(["x"]) };
};
const { speak, stopSpeaking, ocupado, createCorte } = await import("../web/js/voice.js");
const decir = (msg, priv, voz) => new Promise((r) => speak(msg, r, priv, voz));
const VOZ = { partes: [{ id: "a", texto: "Uno." }, { id: "b", texto: "Dos." }] };

beforeEach(() => { stopSpeaking(); pedidos = []; sonado = []; leido = []; respuestas = {}; callado = false; voces = [{ name: "Jorge", lang: "es-ES", localService: true }]; });

test("con partes: pide todas a la vez y las reproduce en orden sin POST", async () => {
  const fin = decir("Uno. Dos.", false, VOZ);
  assert.deepEqual(pedidos.map((p) => p.url), ["/api/tts/a", "/api/tts/b"]);
  await fin;
  assert.equal(sonado.length, 2);
  assert.equal(leido.length, 0);
  assert.equal(ocupado(), false);
});

test("una parte sin audio se lee con la voz del navegador y sigue la cola", async () => {
  respuestas["/api/tts/a"] = 204;
  await decir("Uno. Dos.", false, VOZ);
  assert.deepEqual(leido.map((l) => l.texto), ["Uno."]);
  assert.equal(sonado.length, 1);
  respuestas["/api/tts/b"] = 404; leido = [];
  await decir("Uno. Dos.", false, VOZ);
  assert.deepEqual(leido.map((l) => l.texto), ["Uno.", "Dos."]);
});

test("cortar detiene toda la cola", async () => {
  callado = true; // el primer audio no termina solo
  let fin = false;
  speak("Uno. Dos.", () => { fin = true; }, false, VOZ);
  await tic();
  stopSpeaking();
  await tic();
  assert.equal(sonado.length, 1);
  assert.equal(leido.length, 0);
  assert.equal(fin, false);
  assert.ok(pedidos.every((p) => p.signal.aborted));
});

test("sin voz o con texto privado usa POST /api/tts como antes", async () => {
  await decir("Hola.", false);
  await decir("Secreto.", true, VOZ);
  assert.deepEqual(pedidos.map((p) => `${p.metodo} ${p.url}`), ["POST /api/tts", "POST /api/tts"]);
});

test("sin audio de servidor: habla el navegador sin pedir nada", async () => {
  await decir("Hola.", false, { navegador: true });
  assert.deepEqual(pedidos, []);
  assert.deepEqual(leido.map((l) => l.texto), ["Hola."]);
});

// Corte por silencio: muestras cada 80 ms.
function medir(tramos) {
  let t = 0;
  const corte = createCorte({ silencioMs: 1500, now: () => t });
  for (const [nivel, ms] of tramos) for (let i = 0; i < ms; i += 80) { t += 80; const r = corte.paso(nivel); if (r) return { r, t }; }
  return { r: null, t };
}

test("corte: 1,5 s de silencio después de oír voz, aunque hable desde el primer instante", () => {
  for (const previo of [[[30, 800]], []]) {
    const antes = previo.length ? 800 : 0;
    const { r, t } = medir([...previo, [3000, 2000], [30, 5000]]);
    assert.equal(r, "silencio");
    assert.ok(t - antes - 2000 >= 1400 && t - antes - 2000 <= 1700, String(t));
  }
});

test("corte: sin voz a los 8 s, también en una sala ruidosa; sin señal no decide", () => {
  for (const ruido of [20, 900]) {
    const { r, t } = medir([[ruido, 20000]]);
    assert.equal(r, "sin_voz");
    assert.ok(t >= 8000 && t <= 8200);
  }
  assert.equal(medir([[0, 20000]]).r, null);
});

test("corte: en sala ruidosa se adapta y las pausas cortas no cortan", () => {
  assert.equal(medir([[900, 800], [6000, 1000], [900, 1000], [6000, 1000], [900, 1000]]).r, null);
  assert.equal(medir([[900, 800], [6000, 1000], [900, 2000]]).r, "silencio");
});

test("privado: solo una voz local; sin ninguna local no se lee", async () => {
  respuestas["/api/tts"] = 204;
  const nube = { name: "Alvaro Online (Natural)", lang: "es-ES", localService: false };
  voces = [nube, { name: "Helena", lang: "es-ES", localService: true }];
  await decir("Nota.", true);
  assert.deepEqual(leido.map((l) => l.voz), ["Helena"]);
  voces = [nube, { name: "Zira", lang: "en-US", localService: true }, { name: "SinDato", lang: "es-ES" }];
  leido = [];
  await decir("Nota.", true);
  assert.equal(leido.length, 0);
  assert.equal(ocupado(), false);
  await decir("Público.", false);
  assert.equal(leido.length, 1);
});

// Voz Piper con un worker falso: la frase "falla" no da audio.
const delWorker = [];
let mudo = false;
class WorkerFalso {
  postMessage(m) {
    delWorker.push(m);
    if (m.tipo === "cargar") setImmediate(() => this.onmessage({ data: { tipo: "listo" } }));
    if (m.tipo === "decir" && !mudo) for (const f of m.frases) setImmediate(() => this.onmessage({ data: { tipo: "audio", id: f.id, wav: f.texto.includes("falla") ? null : new ArrayBuffer(44) } }));
  }
  terminate() {}
}

test("Piper: sin Worker queda inactivo; listo, habla todo sin pedir audio al servidor, cae al navegador y se cancela", async () => {
  const { prepararPiper, piperListo } = await import("../web/js/piper.js");
  assert.equal(await prepararPiper({ permiso: true }), false);
  const real = globalThis.fetch;
  globalThis.Worker = WorkerFalso;
  try {
    assert.equal(await prepararPiper(), false); // sin permiso ni descarga previa
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ort: "1", motor: "1", modelos: {}, voz: {} }) });
    assert.equal(await prepararPiper({ permiso: true }), true);
    assert.equal(piperListo(), true);
  } finally { globalThis.fetch = real; delete globalThis.Worker; }
  delWorker.length = 0;
  await decir("Esta es una nota privada. Esta otra frase falla del todo.", true, VOZ);
  assert.deepEqual(pedidos, []);                       // ni POST /api/tts ni partes
  assert.equal(sonado.length, 1);
  assert.deepEqual(leido.map((l) => l.texto), ["Esta otra frase falla del todo."]);
  assert.equal(delWorker.filter((m) => m.tipo === "decir").length, 1); // todas las frases juntas
  await decir("Hola señor.", false, { navegador: true });
  assert.equal(sonado.length, 2);
  mudo = true; delWorker.length = 0; leido = [];
  let fin = false;
  speak("Una frase que se queda esperando.", () => { fin = true; });
  await tic();
  stopSpeaking();
  await tic();
  assert.deepEqual(delWorker.map((m) => m.tipo).slice(-2), ["decir", "cancelar"]);
  assert.equal(fin, false);
  assert.equal(leido.length, 0);
  assert.equal(ocupado(), false);
});

test("/status: varios pedidos seguidos hacen una sola llamada", async () => {
  const { pedirStatus } = await import("../web/js/api.js");
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => { n++; return { ok: true, status: 200, json: async () => ({ n }) }; };
  try {
    const [a, b, c] = await Promise.all([pedirStatus(10), pedirStatus(10), pedirStatus(10)]);
    assert.equal(n, 1);
    assert.ok(a === b && b === c);
    await pedirStatus(10);
    assert.equal(n, 2);
  } finally { globalThis.fetch = real; }
});
