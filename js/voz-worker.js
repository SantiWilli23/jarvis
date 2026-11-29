// Worker de la prueba de voz Supertonic 2 (M5).
// "junto": las 4 sesiones cargadas. "ahorro": vector_estimator y vocoder se crean, se usan y se sueltan.
import { codificar, difundir, vocodificar } from "./supertonic.js";
import { agravar, wav } from "./piper-dsp.js";

const TOTAL = 7;
let ort, urlModelos;
const bajados = new Set();
const seg = (desde) => (performance.now() - desde) / 1000;

async function bajar(url) {
  const cache = await caches.open("prueba-voz").catch(() => null);
  const previo = await cache?.match(url);
  if (previo) return previo.arrayBuffer();
  const r = await fetch(url);
  if (!r.ok) throw new Error(`no pude bajar ${url.split("/").pop()} (HTTP ${r.status})`);
  await cache?.put(url, r.clone()).catch(() => {});
  return r.arrayBuffer();
}

async function archivo(nombre) {
  const datos = await bajar(urlModelos + nombre);
  bajados.add(nombre);
  self.postMessage({ tipo: "progreso", n: bajados.size, total: TOTAL });
  return datos;
}

const json = async (nombre) => JSON.parse(new TextDecoder().decode(await archivo(nombre)));

// El buffer del modelo solo vive dentro de esta función: queda libre al crear la sesión.
async function sesion(nombre) {
  return ort.InferenceSession.create(new Uint8Array(await archivo(`onnx/${nombre}.onnx`)));
}

async function probar({ modo, frases, pasos, urlOrt, ...resto }) {
  const t0 = performance.now();
  urlModelos = resto.urlModelos;
  ort = await import(`${urlOrt}ort.wasm.bundle.min.mjs`);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await bajar(`${urlOrt}ort-wasm-simd-threaded.wasm`);
  const datos = { cfg: await json("onnx/tts.json"), indice: await json("onnx/unicode_indexer.json"), estilo: await json("voice_styles/M5.json") };
  const sesiones = {};
  const fijas = ["duration_predictor", "text_encoder", ...(modo === "junto" ? ["vector_estimator", "vocoder"] : [])];
  for (const n of fijas) sesiones[n] = await sesion(n);
  self.postMessage({ tipo: "cargado", s: seg(t0) });

  let recarga = 0, calculo = 0;
  const medir = async (f) => { const t = performance.now(); const r = await f(); calculo += seg(t); return r; };
  // Usa la sesión fija o, en ahorro, la crea, la usa y la suelta (esa carga se mide aparte).
  const con = async (nombre, usar) => {
    if (sesiones[nombre]) return medir(() => usar(sesiones[nombre]));
    const t = performance.now(), s = await sesion(nombre);
    recarga += seg(t);
    try { return await medir(() => usar(s)); } finally { await s.release(); }
  };

  for (const texto of frases) {
    for (const p of pasos) {
      self.postMessage({ tipo: "calculando", texto, pasos: p });
      recarga = 0; calculo = 0;
      const c = await medir(() => codificar(ort, sesiones, datos, texto));
      const lat = await con("vector_estimator", (s) => difundir(ort, s, c, { pasos: p }));
      const { x, hz } = await con("vocoder", (s) => vocodificar(s, c, lat));
      const voz = await medir(() => agravar(x, hz, -2, 1.15));
      const audio = wav(voz, hz);
      self.postMessage({ tipo: "resultado", texto, pasos: p, calculo, recarga, audio: voz.length / hz, wav: audio }, [audio]);
    }
  }
  self.postMessage({ tipo: "fin" });
}

self.onmessage = async ({ data }) => {
  try { await probar(data); }
  catch (e) { self.postMessage({ tipo: "error", msg: String(e?.message || e).slice(0, 300) }); }
};
