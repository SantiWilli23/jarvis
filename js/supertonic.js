// Inferencia de Supertonic 2 en funciones puras (sin DOM). `ort` llega por parámetro: sirve en worker y en Node.
// datos = { cfg: tts.json, indice: unicode_indexer.json, estilo: voice_styles/M5.json }
// Va en etapas para poder crear y soltar vector_estimator y vocoder por turnos en aparatos con poca memoria.

export function idsDeTexto(texto, indice) {
  return [...`<es>${texto.normalize("NFKD")}</es>`].map((c) => indice[c.codePointAt(0)]).filter((i) => i !== undefined && i >= 0);
}

// Ruido gaussiano reproducible de D x N.
export function latente(D, N, semilla = 7) {
  let s = semilla;
  const azar = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Float32Array.from({ length: D * N }, () => Math.sqrt(-2 * Math.log(Math.max(1e-9, azar()))) * Math.cos(2 * Math.PI * azar()));
}

const real = (ort, x, dims) => new ort.Tensor("float32", x, dims);
const delEstilo = (ort, e) => real(ort, Float32Array.from(e.data.flat(Infinity)), e.dims);

// Etapa 1 (duration_predictor + text_encoder).
export async function codificar(ort, sesiones, datos, texto) {
  const { cfg, indice, estilo } = datos;
  const ids = idsDeTexto(texto, indice), L = ids.length;
  const text_ids = new ort.Tensor("int64", BigInt64Array.from(ids, (i) => BigInt(i)), [1, L]);
  const text_mask = real(ort, new Float32Array(L).fill(1), [1, 1, L]);
  const style_ttl = delEstilo(ort, estilo.style_ttl), style_dp = delEstilo(ort, estilo.style_dp);
  const dur = (await sesiones.duration_predictor.run({ text_ids, style_dp, text_mask })).duration.data[0] / 1.05;
  const text_emb = (await sesiones.text_encoder.run({ text_ids, style_ttl, text_mask })).text_emb;
  const hz = cfg.ae.sample_rate, trozo = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
  const N = Math.ceil((dur * hz) / trozo), D = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor;
  return { text_emb, text_mask, style_ttl, dur, hz, D, N };
}

// Etapa 2 (vector_estimator): quita el ruido en `pasos` pasadas.
export async function difundir(ort, sesion, c, { pasos = 5, semilla = 7 } = {}) {
  let lat = real(ort, latente(c.D, c.N, semilla), [1, c.D, c.N]);
  const latent_mask = real(ort, new Float32Array(c.N).fill(1), [1, 1, c.N]);
  const total_step = real(ort, Float32Array.from([pasos]), [1]);
  for (let p = 0; p < pasos; p++) {
    lat = (await sesion.run({
      noisy_latent: lat, text_emb: c.text_emb, style_ttl: c.style_ttl, latent_mask, text_mask: c.text_mask,
      current_step: real(ort, Float32Array.from([p]), [1]), total_step,
    })).denoised_latent;
  }
  return lat;
}

// Etapa 3 (vocoder).
export async function vocodificar(sesion, c, lat) {
  const y = (await sesion.run({ latent: lat })).wav_tts.data;
  return { x: Float32Array.from(y.subarray(0, Math.floor(c.dur * c.hz))), hz: c.hz };
}

export async function decir(ort, sesiones, datos, texto, opciones) {
  const c = await codificar(ort, sesiones, datos, texto);
  return vocodificar(sesiones.vocoder, c, await difundir(ort, sesiones.vector_estimator, c, opciones));
}
