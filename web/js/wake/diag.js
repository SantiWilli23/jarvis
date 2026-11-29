// Diagnóstico de la escucha: registro circular en sessionStorage. Solo números, estados y versiones; nunca texto ni audio.
const CLAVE = "jarvis_diag_log", MAX = 60;
const ETIQUETA = /^[A-Za-z0-9_.-]{1,32}$/; // sin espacios: aquí no cabe una frase
const oyentes = new Set();
let memoria = null, base = null;

function cargar() {
  if (memoria) return memoria;
  try { memoria = JSON.parse(sessionStorage.getItem(CLAVE)) || []; } catch { memoria = []; }
  return memoria;
}

export function anotar(evento, datos = {}, now = Date.now) {
  const t = now(), lista = cargar();
  base ??= t;
  const x = { t: Math.round(t - base) / 1000, e: evento };
  for (const [k, v] of Object.entries(datos)) {
    if (typeof v === "number" && Number.isFinite(v)) x[k] = Math.round(v * 100) / 100;
    else if (typeof v === "boolean" || (typeof v === "string" && ETIQUETA.test(v))) x[k] = v;
  }
  lista.push(x);
  if (lista.length > MAX) lista.splice(0, lista.length - MAX);
  try { sessionStorage.setItem(CLAVE, JSON.stringify(lista)); } catch { /* sin almacenamiento */ }
  for (const f of oyentes) f();
}
export const registro = () => cargar().map(({ t, e, ...resto }) => `${t} ${e} ${Object.entries(resto).map(([k, v]) => `${k}=${v}`).join(" ")}`.trim()).join("\n");
export const alAnotar = (f) => { oyentes.add(f); };

try { window.addEventListener("jarvis:voz-diag", (ev) => anotar("voz", ev.detail || {})); } catch { /* sin window */ }
