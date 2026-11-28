// Voz Piper en el aparato (fachada). Sin Worker (o en las pruebas de Node) queda inactiva y habla lo de siempre.
import { api, getToken } from "./api.js";

const MARCA = "jarvis_piper";
const MAX = 1500, CORTO = 20, PRIMERA = 80;
let worker = null, listo = false, cargando = null, persistido = false, usado = false, sig = 0, lote = [];
const pendientes = new Map(); // id -> resolver

export const piperListo = () => listo;

const marcado = () => { try { return localStorage.getItem(MARCA) === "1"; } catch { return false; } };
const avisar = (estado) => { try { window.dispatchEvent(new CustomEvent("jarvis:piper", { detail: { estado } })); } catch { /* sin window */ } };

function soltarPendientes() {
  lote = [];
  for (const res of pendientes.values()) res(null);
  pendientes.clear();
}

function cerrar() {
  worker?.terminate();
  worker = null; listo = false; cargando = null;
  soltarPendientes();
}

// Carga el motor y el modelo. Sin permiso solo si ya se descargó antes (marca local). Resuelve true si quedó lista.
export function prepararPiper({ permiso = false } = {}) {
  if (typeof Worker === "undefined" || (!permiso && !marcado())) return Promise.resolve(false);
  if (listo) return Promise.resolve(true);
  usado = true;
  if (cargando) return cargando;
  avisar("cargando");
  cargando = (async () => {
    const info = await api("/voz/estado");
    if (!info?.ort || !info.motor) throw new Error("sin motor de voz");
    if (!persistido) { persistido = true; try { navigator.storage?.persist?.()?.catch(() => {}); } catch { /* sin API */ } }
    const w = (worker = new Worker("/js/piper-worker.js", { type: "module" }));
    await new Promise((ok, mal) => {
      w.onmessage = ({ data }) => {
        if (data.tipo === "listo") ok();
        else if (data.tipo === "error") mal(new Error(data.msg));
        else if (data.tipo === "audio") {
          pendientes.get(data.id)?.(data.wav ? new Blob([data.wav], { type: "audio/wav" }) : null);
          pendientes.delete(data.id);
        }
      };
      w.onerror = (e) => { mal(new Error(e?.message || "worker caído")); if (listo && worker === w) { cerrar(); avisar("error"); } };
      w.postMessage({ tipo: "cargar", info, token: getToken() });
    });
    if (worker !== w) return false;
    listo = true;
    try { localStorage.setItem(MARCA, "1"); } catch { /* modo privado */ }
    avisar("lista");
    return true;
  })().catch((e) => { console.warn("[piper]", e?.message); cerrar(); avisar("error"); return false; });
  return cargando;
}

// WAV de una frase, o null. Las pedidas en el mismo turno van juntas al worker.
export function sintetizar(texto) {
  if (!listo) return Promise.resolve(null);
  return new Promise((res) => {
    const id = ++sig;
    pendientes.set(id, res);
    if (!lote.length) {
      queueMicrotask(() => {
        if (lote.length) worker?.postMessage({ tipo: "decir", frases: lote });
        lote = [];
      });
    }
    lote.push({ id, texto });
  });
}

export function cancelarPiper() {
  if (!worker || !listo) return;
  soltarPendientes();
  worker.postMessage({ tipo: "cancelar" });
}

// Texto -> frases para generar en orden: sin adornos, máximo ~1500 caracteres.
export function frases(texto) {
  let t = String(texto ?? "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?:https?:\/\/|www\.)\S*[^\s.,;:!?)]/gi, " ")
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}‍️⃣*#]/gu, " ")
    .replace(/[^\S\n]+/g, " ").trim();
  if (t.length > MAX) t = t.slice(0, MAX).replace(/\s+\S*$/, "");
  const out = [];
  let junto = "";
  for (const trozo of t.split(/(?<=[.!?…:;])\s+|\n+/)) {
    if (!/[\p{L}\p{N}]/u.test(trozo)) continue;
    junto = junto ? `${junto} ${trozo.trim()}` : trozo.trim();
    if (junto.length >= CORTO) { out.push(junto); junto = ""; }
  }
  if (junto) { if (out.length) out[out.length - 1] += ` ${junto}`; else out.push(junto); }
  // Una primera frase larga se corta en una coma, para empezar a hablar antes.
  if (out[0]?.length > PRIMERA) {
    const comas = [...out[0].matchAll(/,(?=\s)/g)].map((m) => m.index + 1).filter((i) => i >= CORTO && out[0].length - i >= CORTO);
    const corte = comas.filter((i) => i <= PRIMERA).at(-1) ?? comas[0];
    if (corte) out.splice(0, 1, out[0].slice(0, corte), out[0].slice(corte).trim());
  }
  return out;
}

try {
  window.addEventListener("pagehide", () => { if (worker) cerrar(); });
  // De vuelta desde la caché de páginas: se carga otra vez.
  window.addEventListener("pageshow", (e) => { if (e.persisted && usado) prepararPiper(); });
} catch { /* sin window */ }
