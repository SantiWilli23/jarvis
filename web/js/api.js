// Cliente REST. El token vive en localStorage y viaja en la cabecera Authorization (el servidor guarda además una cookie HttpOnly de respaldo).
import { confirmarSesion } from "./sesion.js";
const KEY = "jarvis_token";
let onUnauthorized = () => {};

export const getToken = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
export const setToken = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* modo privado */ } };
export const onAuthLost = (fn) => { onUnauthorized = fn; };

// Recupera el token desde la cookie del servidor si el navegador perdió localStorage.
export async function restaurarSesion() {
  try {
    const r = await fetch("/api/auth/restore", { method: "POST", headers: { "x-requested-with": "jarvis" }, cache: "no-store" });
    if (!r.ok) return false;
    const { token } = await r.json();
    if (!token) return false;
    setToken(token); return true;
  } catch { return false; }
}

// Un 401 no cierra la sesión: se confirma con /auth/me (2 veces). Red caída o servidor dormido => se conserva el token.
let confirmando = null;
function sesionCaida() {
  if (!getToken()) { onUnauthorized(); return Promise.resolve("caida"); }
  if (!confirmando) {
    confirmando = (async () => {
      const r = await confirmarSesion(async () => (await fetch("/api/auth/me", { headers: { authorization: `Bearer ${getToken()}`, "x-requested-with": "jarvis" }, cache: "no-store" })).status);
      if (r === "caida") { if (await restaurarSesion()) return "valida"; setToken(""); onUnauthorized(); }
      return r;
    })().finally(() => { confirmando = null; });
  }
  return confirmando;
}

export async function api(path, { method = "GET", body, raw, headers = {}, auth = true, signal } = {}) {
  const h = { "x-requested-with": "jarvis", ...headers };
  if (auth && getToken()) h.authorization = `Bearer ${getToken()}`;
  let payload = raw;
  if (body !== undefined) { h["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(`/api${path}`, { method, headers: h, body: payload, signal });
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (res.status === 401 && auth && path !== "/auth/login" && path !== "/auth/logout") await sesionCaida();
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}

export const login = (password) => api("/auth/login", { method: "POST", body: { password, deviceName: navigator.userAgent.includes("iPhone") ? "iPhone" : "Navegador" }, auth: false });
export const getStatus = () => api("/status");

// Un solo GET /status para todos los que lo piden seguidos (fin de la respuesta, avisos del ws, Pro).
// Espera `espera` ms sin pedidos nuevos, con un tope de 2 s para que una ráfaga no lo aplace para siempre.
let tanda = null;
export function pedirStatus(espera = 400) {
  if (!tanda) {
    tanda = { desde: Date.now() };
    tanda.promesa = new Promise((res, rej) => { tanda.ir = () => { tanda = null; getStatus().then(res, rej); }; });
  }
  clearTimeout(tanda.reloj);
  tanda.reloj = setTimeout(tanda.ir, Math.max(0, Math.min(espera, tanda.desde + 2000 - Date.now())));
  return tanda.promesa;
}
// voz: la respuesta se leerá en voz alta (el servidor adelanta el audio); nunca con texto privado.
export const sendChat = (text, priv, conversationId, engine = "auto", voz = false) => api("/chat", { method: "POST", body: { text, private: !!priv, conversationId, source: "voz", engine, reproductor: { activo: !!window.jarvisMusica?.estado().activo }, ...(voz && !priv ? { voz: true } : {}) } });
export const getConnect = () => api("/connect");
export const runTool = (name, args = {}) => api(`/tools/${name}`, { method: "POST", body: args });
export const googleStart = () => api("/connect/google/start", { method: "POST", body: {} });
export const getSettings = () => api("/settings");
export const putSettings = (modo) => api("/settings", { method: "PUT", body: { modo } });
export const transcribe = (blob, { signal } = {}) => api("/stt", { method: "POST", signal, raw: blob, headers: { "content-type": blob.type || "audio/mp4" } });
export const decideApproval = (id, approve) => api(`/approvals/${id}`, { method: "POST", body: { approve } });
export const pendingApprovals = () => api("/approvals");
export const deleteTask = (id) => api(`/tasks/${id}`, { method: "DELETE" });
export const approveReview = (id) => api(`/tasks/${id}/approve-review`, { method: "POST", body: {} });
export const logout = () => api("/auth/logout", { method: "POST", body: {} });

// Aviso "despertando…": Render (plan gratis) duerme el servidor. Reintenta /health hasta que responda.
export async function waitForServer(onWaiting, onReady) {
  let waiting = false;
  for (;;) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch("/health", { signal: ctl.signal, cache: "no-store" });
      clearTimeout(timer);
      if (r.ok) { if (waiting) onReady(); return; }
    } catch { /* sigue dormido */ }
    if (!waiting) { waiting = true; onWaiting(); }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
