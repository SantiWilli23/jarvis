// Worker: voz Piper sintetizada en el aparato. El texto no sale de aquí; el servidor solo sirve archivos.
// Fonemizador: piper_phonemize (piper-wasm, https://github.com/diffusionstudio/piper-wasm), que incluye
// espeak-ng, GPL-3.0 (código fuente: https://github.com/espeak-ng/espeak-ng). Ver docs/VOZ-PIPER.md.
import { agravar, wav } from "./piper-dsp.js";

const CACHE = "jarvis-voz-v1";
let ort = null, sesion = null, crearFonemizador = null, wasmFonemas = null, datosFonemas = null, config = null, voz = null;
let generacion = 0, cola = Promise.resolve();

// Primero cualquier caché (el wasm de ORT puede estar ya en la de "Hey Jarvis"); si no, red y a la propia.
async function bajar(url, headers, usadas) {
  usadas.add(new URL(url, location.origin).href);
  try { const c = await caches.match(url); if (c) return await c.arrayBuffer(); } catch { /* sin Cache API */ }
  const r = await fetch(url, { headers, cache: "no-store" });
  if (!r.ok) throw new Error(`no pude bajar ${url.split("?")[0]} (HTTP ${r.status})`);
  try { await (await caches.open(CACHE)).put(url, r.clone()); } catch { /* sin espacio: se baja otra vez luego */ }
  return r.arrayBuffer();
}

async function cargar({ info, token }) {
  const usadas = new Set(), v = encodeURIComponent(info.ort), m = encodeURIComponent(info.motor);
  const auth = { authorization: `Bearer ${token}`, "x-requested-with": "jarvis" };
  voz = info.voz;
  ort = await import(`/vendor/ort/ort.mjs?v=${v}`);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await bajar(`/vendor/ort/ort.wasm?v=${v}`, {}, usadas);
  crearFonemizador = (await import(`/api/voz/motor/piper_phonemize.js?v=${m}`)).default; // va con la cookie de sesión
  wasmFonemas = await bajar(`/api/voz/motor/piper_phonemize.wasm?v=${m}`, auth, usadas);
  datosFonemas = await bajar(`/api/voz/motor/piper_phonemize.data?v=${m}`, auth, usadas);
  let modelo = null;
  for (const [nombre, sha] of Object.entries(info.modelos)) {
    const datos = await bajar(`/api/voz/modelos/${nombre}?h=${sha}`, auth, usadas);
    if (nombre.endsWith(".json")) config = JSON.parse(new TextDecoder().decode(datos));
    else modelo = new Uint8Array(datos);
  }
  sesion = await ort.InferenceSession.create(modelo);
  try { const c = await caches.open(CACHE); for (const k of await c.keys()) if (!usadas.has(k.url)) await c.delete(k); } catch { /* da igual */ }
}

// Una instancia de fonemizador por respuesta: todas las frases en un solo callMain (una línea JSON por frase).
async function fonemizar(textos) {
  const lineas = [];
  const m = await crearFonemizador({
    print: (l) => lineas.push(l), printErr: () => {},
    wasmBinary: wasmFonemas, getPreloadedPackage: () => datosFonemas,
    locateFile: (u) => `/api/voz/motor/${u}`,
  });
  m.callMain(["-l", config.espeak.voice, "--input", JSON.stringify(textos.map((text) => ({ text }))), "--espeak_data", "/espeak-ng-data"]);
  if (lineas.length !== textos.length) throw new Error("fonemas incompletos");
  return lineas.map((l) => JSON.parse(l).phoneme_ids);
}

async function sintetizar(ids) {
  const n = config.inference, largo = voz.length_scale ?? 1 / (voz.velocidad || 1);
  const r = await sesion.run({
    input: new ort.Tensor("int64", BigInt64Array.from(ids, (i) => BigInt(i)), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([n.noise_scale, largo, n.noise_w]), [3]),
  });
  const hz = config.audio.sample_rate;
  return wav(agravar(r.output.data, hz, -(voz.gravedad || 0), 1), hz);
}

async function decir(frases, mia) {
  let ids = null;
  try { if (mia === generacion) ids = await fonemizar(frases.map((f) => f.texto)); } catch (e) { console.warn("[piper]", e?.message); }
  for (let i = 0; i < frases.length; i++) {
    await new Promise((r) => setTimeout(r, 0)); // deja entrar un "cancelar"
    if (mia !== generacion) return;
    let audio = null;
    try { if (ids) audio = await sintetizar(ids[i]); } catch (e) { console.warn("[piper]", e?.message); }
    self.postMessage({ tipo: "audio", id: frases[i].id, wav: audio }, audio ? [audio] : []);
  }
}

self.onmessage = async ({ data }) => {
  if (data.tipo === "cancelar") generacion++;
  else if (data.tipo === "decir") { const mia = generacion; cola = cola.then(() => decir(data.frases, mia)); }
  else if (data.tipo === "cargar") {
    try { await cargar(data); self.postMessage({ tipo: "listo" }); }
    catch (e) { self.postMessage({ tipo: "error", msg: String(e?.message || e).slice(0, 200) }); }
  }
};
