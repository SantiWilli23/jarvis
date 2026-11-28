// Clasificador por reglas (sin modelo). Devuelve { kind, private }.
// kind: charla | razonamiento | foto_video | investigacion | revision | datos | accion_pc | privado
export const RE_PRIVADO = /\b(privad[oa]|confidencial|secret[oa]|contrase[ñn]a|clave\s+de|mi\s+banco|tarjeta|salud|m[eé]dic[oa]|mesada|lucas|lukas|luka)\b|\bgast[eé](?![a-zñ])/i;
const RE_ACCION_PC = /\b((en\s+(mi\s+|el\s+|este\s+)?|mi\s+|este\s+)(pc|ordenador|computadora|computador|compu|port[aá]til)\b|abre\s+(el|la|mi)|ejecuta|compila|despliega|haz\s+(un\s+)?commit|git\s+\w+|arregla\s+(el|la)\s+(bug|c[oó]digo)|programa|refactoriza|crea\s+(un\s+)?(archivo|carpeta)|borra\s+(el|la|los)\s+archivo)/i;
const RE_INVESTIGACION = /\b(investiga|busca\s+en\s+(internet|la\s+web)|[uú]ltimas\s+noticias|noticias\s+de|qui[eé]n\s+gan[oó]|precio\s+actual|qu[eé]\s+pas[oó])\b/i;
// Búsqueda explícita con el navegador (docs/NAV.md): nunca es una acción del PC aunque la consulta lo parezca.
const RE_NAV = /^\s*(jarvis[,.:]?\s+)?b[uú]sca(me)?\s+(en\s+google|con\s+el\s+navegador)\b/i;
const RE_REVISION = /\b(revisa|revisar|rev[ií]same|encuentra\s+(la\s+)?falla|qu[eé]\s+falla|busca\s+errores)\b/i;
const RE_DATOS = /\b(estad[ií]sticas|cifras|datos\s+(de|sobre)|tendencias?|v[ií]deos?\s+(de|sobre))\b/i;
const RE_RAZONAMIENTO = /\b(por\s*qu[eé]|explica|compara|analiza|calcula|demuestra|resuelve|paso\s+a\s+paso|ventajas|desventajas|planifica|estrategia)\b/i;

export function classify(text, { attachments = [], flagPrivate = false } = {}) {
  const t = String(text || "");
  const priv = !!flagPrivate || RE_PRIVADO.test(t);
  let kind = "charla";
  if (attachments.some((a) => /^(image|video)\//.test(a.mime || a))) kind = "foto_video";
  else if (RE_NAV.test(t)) kind = "investigacion";
  else if (RE_ACCION_PC.test(t)) kind = "accion_pc";
  else if (RE_REVISION.test(t)) kind = "revision";
  else if (RE_INVESTIGACION.test(t)) kind = "investigacion";
  else if (RE_DATOS.test(t)) kind = "datos";
  else if (RE_RAZONAMIENTO.test(t) || t.length > 280) kind = "razonamiento";
  if (priv) kind = kind === "accion_pc" ? "accion_pc" : "privado";
  return { kind, private: priv };
}
