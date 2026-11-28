// Cuenta regresiva del modo estudio en la hoja "Estudiar" (/api/estudio). Se recalcula siempre desde `fin`.
// (js/estudio.js es otra cosa: la página "Estudio de código".)
import { api, getToken } from "./api.js";

export const reloj = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

const caja = typeof document !== "undefined" ? document.getElementById("est-sesion") : null;
if (caja) {
  let datos = null, desfase = 0, timer = null, visible = false;
  const parar = () => { clearInterval(timer); timer = null; };
  const pintar = () => {
    const s = datos?.sesion;
    const resta = s ? s.fin - (Date.now() + desfase) : 0;
    const partes = [];
    if (s) partes.push(resta > 0 ? `${s.materia || "Estudio"}: quedan ${reloj(resta)}` : "Descanso, señor.");
    if (datos?.racha) partes.push(`Racha: ${datos.racha} ${datos.racha === 1 ? "día" : "días"}`);
    caja.textContent = partes.join(" · ");
    caja.hidden = !partes.length;
    if (resta <= 0) parar();
  };
  const cargar = async () => {
    if (!getToken()) return;
    try { datos = await api("/estudio"); } catch { return; }
    desfase = datos.ahora - Date.now(); // reloj del teléfono contra el del servidor
    parar();
    if (visible && datos.sesion) timer = setInterval(pintar, 1000);
    pintar();
  };
  window.addEventListener("jarvis:vista", (e) => {
    visible = e.detail?.vista === "estudiar";
    if (visible) cargar();
    else parar();
  });
  window.addEventListener("jarvis:respuesta", (e) => { if (visible && ["funcion", "escena"].includes(e.detail?.status)) cargar(); });
  document.addEventListener("visibilitychange", () => { if (visible && !document.hidden) cargar(); });
}
