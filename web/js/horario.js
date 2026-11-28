// Horario de clases (docs/FUNCIONES.md). Panel de "Más". Todo texto va con textContent o value.
import { api, getToken } from "./api.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const DIAS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
let datos = null, filas = [], cosas = [], pegado = "", aviso = "", sucio = false, esBorrador = false, reloj = null;

function tomar(d) {
  datos = d;
  if (sucio) return; // no pisar lo que se está corrigiendo
  esBorrador = !!d.borrador;
  filas = (d.borrador || d.bloques).map((b) => ({ sala: "", ...b }));
  cosas = Object.entries(d.llevar).map(([ramo, que]) => ({ ramo, que }));
}
async function cambiar(body, ok = "") {
  try { sucio = false; tomar(await api("/horario", { method: "PUT", body })); aviso = ok; }
  catch (e) { sucio = true; aviso = e.data?.mensaje || "No se pudo. Reintente."; }
  pintar();
}
function boton(texto, fn) {
  const b = el("button", "", texto);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
const fila = (...hijos) => { const d = el("div", "menu"); d.append(...hijos); return d; };
function campo(obj, k, etiqueta, tipo = "text", max = 60) {
  const i = el("input");
  i.type = tipo; i.value = obj[k] ?? ""; i.placeholder = etiqueta; i.maxLength = max;
  i.setAttribute("aria-label", etiqueta);
  i.addEventListener("input", () => { obj[k] = i.value; sucio = true; });
  return i;
}
function filaBloque(b) {
  const dia = el("select", "motor");
  dia.setAttribute("aria-label", "Día");
  DIAS.forEach((n, i) => { const o = el("option", "", n); o.value = String(i + 1); dia.append(o); });
  dia.value = String(b.dia);
  dia.addEventListener("change", () => { b.dia = Number(dia.value); sucio = true; });
  const li = el("li");
  li.append(fila(dia, campo(b, "ramo", "Ramo"), campo(b, "inicio", "Inicio", "time"), campo(b, "fin", "Fin", "time"), campo(b, "sala", "Sala", "text", 20),
    boton("Quitar", () => { filas = filas.filter((x) => x !== b); sucio = true; pintar(); })));
  return li;
}

async function leerFoto(archivo) {
  if (!archivo) return;
  try {
    sucio = false;
    tomar(await api("/horario/foto", { method: "POST", raw: await reducir(archivo), headers: { "content-type": "image/jpeg" } }));
    aviso = "Foto enviada a Claude en su PC.";
  } catch (e) { aviso = e.data?.mensaje || "No se pudo subir la foto. Reintente."; }
  pintar();
}

function pintar() {
  const panel = $("panel-horario");
  clearTimeout(reloj);
  if (!panel || !datos) return;
  const hijos = [el("h2", "", "Horario")];
  const area = el("textarea");
  area.rows = 4; area.maxLength = 8000; area.value = pegado; area.placeholder = "Pegue aquí su horario";
  area.setAttribute("aria-label", "Horario pegado");
  area.addEventListener("input", () => { pegado = area.value; });
  hijos.push(fila(area, boton("Leer con Claude", () => cambiar({ pegado }, "Enviado a Claude en su PC."))));
  const archivo = el("input");
  archivo.type = "file"; archivo.accept = "image/*"; archivo.hidden = true;
  archivo.addEventListener("change", () => leerFoto(archivo.files?.[0]));
  hijos.push(archivo, fila(boton("Leer una foto del horario", () => archivo.click())));
  if (!datos.pc) hijos.push(el("p", "mem", "El PC está apagado o en pausa: el texto pegado no se puede leer ahora. Puede anotar las clases a mano."));
  if (datos.trabajo) hijos.push(el("p", "mem", datos.trabajo.mensaje));
  if (aviso) hijos.push(el("p", "mem", aviso));
  if (esBorrador) hijos.push(el("p", "mem", "Revise lo que leyó Claude, corrija y guarde. Reemplaza el horario actual."));
  const ul = el("ul", "mem");
  ul.append(...filas.map(filaBloque));
  hijos.push(ul, fila(
    boton("Agregar clase", () => { filas.push({ dia: 1, inicio: "08:00", fin: "09:30", ramo: "", sala: "" }); sucio = true; pintar(); }),
    boton("Guardar horario", () => cambiar({ bloques: filas }, "Horario guardado.")),
    ...(esBorrador ? [boton("Descartar", () => { sucio = false; cambiar({ descartar: true }); })] : []),
  ));
  hijos.push(el("h3", "", "Qué llevar"));
  for (const c of cosas) hijos.push(fila(campo(c, "ramo", "Ramo"), campo(c, "que", "Qué llevar", "text", 120)));
  hijos.push(fila(
    boton("Agregar", () => { cosas.push({ ramo: "", que: "" }); sucio = true; pintar(); }),
    boton("Guardar qué llevar", () => cambiar({ llevar: Object.fromEntries(cosas.filter((c) => c.ramo.trim()).map((c) => [c.ramo, c.que])) }, "Guardado.")),
  ));
  hijos.push(fila(boton(datos.vacaciones ? "Volví a clases" : "Estoy de vacaciones", () => cambiar({ vacaciones: !datos.vacaciones }))));
  panel.replaceChildren(...hijos);
  panel.hidden = false;
  if (datos.trabajo?.activo) reloj = setTimeout(esperar, 5000);
}
// Mientras Claude lee: solo se repinta si cambió algo.
async function esperar() {
  try {
    const d = await api("/horario");
    if (JSON.stringify(d) !== JSON.stringify(datos)) { tomar(d); aviso = ""; return pintar(); }
  } catch { /* sin red */ }
  reloj = setTimeout(esperar, 5000);
}
async function cargar() {
  if (!getToken()) return;
  try { tomar(await api("/horario")); } catch { return; }
  pintar();
}

if (typeof document !== "undefined" && $("panel-horario")) {
  window.addEventListener("jarvis:mas", () => { aviso = ""; cargar(); });
}
