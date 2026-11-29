// DSP de la voz Piper (sin navegador ni dependencias): bajar el tono y empaquetar WAV.

// st: semitonos (negativo = más grave); vel: velocidad. Duración de salida = x.length / vel.
export function agravar(x, hz, st, vel = 1) {
  if (!st && vel === 1) return x;
  const r = Math.pow(2, st / 12);
  const y = new Float32Array(Math.floor((x.length - 1) / r));
  for (let i = 0; i < y.length; i++) { const p = i * r, j = p | 0; y[i] = x[j] + (x[j + 1] - x[j]) * (p - j); }
  const N = Math.round(hz * 0.04), H = N >> 1, S = Math.round(hz * 0.012), out = new Float32Array(Math.round(x.length / vel));
  const v = (i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let prev = 0;
  for (let o = 0, k = 0; o + N <= out.length; o += H, k++) {
    const ideal = Math.round((o * vel) / r);
    let mejor = Math.min(ideal, y.length - N);
    if (k) {
      const meta = prev + H;
      let max = -Infinity;
      for (let c = Math.max(0, ideal - S); c <= Math.min(y.length - N, ideal + S); c++) {
        let s = 0;
        for (let i = 0; i < H; i += 4) s += y[c + i] * (y[meta + i] || 0);
        if (s > max) { max = s; mejor = c; }
      }
    }
    if (mejor < 0) break;
    for (let i = 0; i < N; i++) out[o + i] += y[mejor + i] * v(i);
    prev = mejor;
  }
  return out;
}

// Float32 -> WAV mono de 16 bits (ArrayBuffer), normalizado al pico.
export function wav(x, hz) {
  const b = new DataView(new ArrayBuffer(44 + x.length * 2));
  const t = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  let max = 0.01;
  for (const v of x) max = Math.max(max, Math.abs(v));
  t(0, "RIFF"); b.setUint32(4, 36 + x.length * 2, true); t(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, hz, true); b.setUint32(28, hz * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); t(36, "data"); b.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) b.setInt16(44 + i * 2, (x[i] / max) * 29000, true);
  return b.buffer;
}
