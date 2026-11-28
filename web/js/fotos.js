// Foto de estudio y panel Apuntes (hoja Estudiar). La foto se reduce aquí: al redibujarla se pierden EXIF y GPS.
import { api, getToken } from "./api.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ESTADOS = { espera: "Esperando al PC", proceso: "Leyendo…", error: "No se pudo leer" };
const LADO = 1568;
let visible = false, reloj = null;
const abiertos = new Set();
const msg = (t) => { $("foto-msg").textContent = t || ""; };

export async function reducir(archivo) {
  const img = await createImageBitmap(archivo, { imageOrientation: "from-image" });
  const k = Math.min(1, LADO / Math.max(img.width, img.height));
  const c = el("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  const jpeg = (q) => new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error("canvas"))), "image/jpeg", q));
  const b = await jpeg(0.8);
  return b.size > 1_500_000 ? jpeg(0.6) : b;
}

function boton(texto, fn) {
  const b = el("button", "", texto);
  b.type = "button";
  b.addEventListener("click", async () => {
    b.disabled = true;
    try { await fn(); } catch (e) { msg(e.data?.mensaje || "No se pudo. Reintente."); }
    await pintar();
  });
  return b;
}

function tarjeta(a) {
  const li = el("li", "tarjeta");
  li.append(el("small", "", [a.materia, new Date(a.creado).toLocaleDateString("es", { day: "numeric", month: "short" }), ESTADOS[a.estado]].filter(Boolean).join(" · ")));
  li.append(el("b", "", a.titulo || "Foto"));
  if (a.estado === "listo") {
    if (abiertos.has(a.id)) {
      for (const [titulo, t] of [["Explicación", a.explicacion], ["Dice", a.texto]]) {
        if (!t) continue;
        const p = el("p", "", t);
        p.style.whiteSpace = "pre-wrap";
        li.append(el("small", "", titulo), p);
      }
    }
    li.append(boton(abiertos.has(a.id) ? "Ocultar" : "Ver", async () => { if (!abiertos.delete(a.id)) abiertos.add(a.id); }));
  }
  if (a.reintentable) li.append(boton("Reintentar", () => api(`/fotos/${a.id}/reintentar`, { method: "POST", body: {} })));
  li.append(boton("Borrar", async () => { if (window.confirm("¿Borrar este apunte?")) await api(`/fotos/${a.id}`, { method: "DELETE" }); }));
  return li;
}

async function pintar() {
  clearTimeout(reloj);
  if (!getToken()) return;
  let d;
  try { d = await api("/fotos"); } catch { return; }
  $("foto-lista").replaceChildren(...d.apuntes.map(tarjeta));
  if (d.pc && !d.ve && d.apuntes.some((a) => a.estado === "espera")) msg("Si la foto no avanza, actualice Jarvis en su PC.");
  if (visible && d.apuntes.some((a) => a.estado === "proceso" || a.estado === "espera")) reloj = setTimeout(pintar, 6000);
}

async function subir() {
  const archivo = $("foto-archivo").files?.[0];
  if (!archivo) return;
  $("foto-tomar").disabled = true; msg("Subiendo…");
  try {
    const q = new URLSearchParams({ modo: $("foto-modo").value, materia: $("foto-materia").value.trim() });
    const r = await api(`/fotos?${q}`, { method: "POST", raw: await reducir(archivo), headers: { "content-type": "image/jpeg" } });
    msg(r.mensaje);
    if ($("foto-modo").value === "explicar") abiertos.add(r.id); // al quedar lista se ve sola
  } catch (e) { msg(e.data?.mensaje || "No se pudo subir la foto. Reintente."); }
  $("foto-archivo").value = "";
  $("foto-tomar").disabled = false;
  await pintar();
}

if (typeof document !== "undefined" && $("foto-tomar")) {
  $("foto-tomar").addEventListener("click", () => $("foto-archivo").click());
  $("foto-archivo").addEventListener("change", subir);
  window.addEventListener("jarvis:vista", (e) => { visible = e.detail?.vista === "estudiar"; if (visible) pintar(); else clearTimeout(reloj); });
  window.addEventListener("jarvis:respuesta", (e) => { if (visible && e.detail?.status === "funcion") pintar(); });
  new MutationObserver(() => {
    if ($("login").hidden) return;
    $("foto-lista").replaceChildren(); $("foto-materia").value = ""; abiertos.clear(); msg("");
  }).observe($("login"), { attributes: true, attributeFilter: ["hidden"] });
}
