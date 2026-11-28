// Repaso por voz: "pregúntame de historia". Sin modelo: usa las tarjetas de server/repaso.js y corrige por palabras clave.
// Escolar y privado: la pregunta y la respuesta nunca van a messages ni al bus; al Atajo y a Telegram no viaja contenido.
import { get, run } from "./db/client.js";
import { plano, parseEscolarIntent } from "./escolar-intents.js";
import { parseRepasoIntent } from "./repaso.js";
import { detectDirect } from "./queue/direct.js";
import { parsePhoneIntent } from "./phone/intents.js";
import { parseMusicIntent } from "./music/intents.js";
import { parsePcIntent } from "./pc/intents.js";
import { parseNavIntent } from "./nav-intents.js";
import { parseJuegoIntent } from "./games.js";
import { parseRecordatorio } from "./funciones/recordatorios.js";
import { ZONA } from "./funciones/comun.js";

const KEY = "repaso_voz", CADUCA_MS = 5 * 60_000, MAX_PREGUNTAS = 10;
const GUARDADO = "(Repaso por voz. No se guarda en la conversación.)";
const FUERA = "Véalo en Jarvis, en Repaso, señor.";
const PREPARANDO = (m) => `Estoy preparando las preguntas, señor; en un minuto me dice 'pregúntame de ${m}' otra vez.`;

const EMPEZAR = /^(?:preguntame|hazme (?:unas )?preguntas) (?:de|sobre) (?:la materia de )?(.{2,40})$/;
const PASAR = /^(?:no se|no lo se|no me acuerdo|ni idea|paso|siguiente|la siguiente)$/;
const REPETIR = /^(?:repite|repitela|repite la pregunta|repiteme la pregunta|otra vez|de nuevo)$/;
const REVELAR = /^(?:cual era|cual era la respuesta|cual es la respuesta|dime la respuesta)$/;
const FIN = /^(?:terminamos|termina|terminar|basta|ya basta|suficiente|salir del repaso)$/;
const SI = /^(?:si|sip|si cuenta|cuenta|cuentala|correcta|si es correcta|si senor|vale|dale)$/;
const NO = /^(?:no|nop|no cuenta|incorrecta|no es correcta|no senor)$/;
// Órdenes que sacan del repaso para que la frase siga su camino normal.
const ORDEN = /^(?:pon|ponme|ponle|apaga|apagame|enciende|enciendeme|prende|recuerdame|avisame|abre|abreme|cierra|busca|buscame|investiga|revisa|activa|desactiva|reproduce|anota|agrega|envia|manda|mandale|llama|llamame|frena|freno|detente|detenlo|deten todo|alto|pausa|silencio|crea|borra|hazme|dime|muestrame|repasemos|(?:sube|baja)(?: el| la)? (?:volumen|brillo)|buenos dias|mis (?:recordatorios|notas|rutinas)|me saque|que (?:hora|tiempo|tareas|me toca|tengo))\b/;

const VACIAS = new Set("a al algo ante asi como con cual cuando de del desde donde e el ella ellas ellos en entre era eran es esa ese eso esta este esto fue fueron ha han hay la las le les lo los mas me mi muy ni o para pero por porque que quien se ser si sin sobre son su sus tambien tiene tienen u un una uno unos unas y ya yo creo seria llama llamado".split(" "));
// "uno" no se convierte: casi siempre es artículo.
const NUMEROS = Object.fromEntries("cero . dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte".split(" ").map((w, i) => [w, String(i)]).filter(([w]) => w !== "."));
Object.assign(NUMEROS, { treinta: "30", cuarenta: "40", cincuenta: "50", sesenta: "60", setenta: "70", ochenta: "80", noventa: "90", cien: "100", mil: "1000" });

// Minúsculas sin tildes ni puntuación; "1.000" -> "1000", "3,5" -> "3.5", "ocho" -> "8", sin plural.
function palabras(s) {
  return String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/(\d)[. ](?=\d{3}(?!\d))/g, "$1").replace(/(\d),(?=\d)/g, "$1.")
    .replace(/[^a-z0-9.]+/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").split(" ").filter(Boolean)
    .map((w) => NUMEROS[w] ?? (w.length > 4 ? w.replace(/(?:es|s)$/, "") : w.length > 3 ? w.replace(/s$/, "") : w));
}
const esNumero = (w) => /^\d+(?:\.\d+)?$/.test(w);
const sinPunto = (s) => s.replace(/[.\s]+$/, "");

// "si" | "duda" | "no": palabras clave de la respuesta (sin las que ya trae la pregunta) y sus números.
export function evaluar(dicho, respuesta, pregunta = "") {
  const mias = new Set(palabras(dicho)), todas = [...new Set(palabras(respuesta))];
  const enPregunta = new Set(palabras(pregunta));
  let claves = todas.filter((w) => esNumero(w) || (!VACIAS.has(w) && !enPregunta.has(w)));
  if (!claves.length) claves = todas;
  if (!mias.size || !claves.length) return "no";
  const aciertos = claves.filter((w) => mias.has(w)).length, parte = aciertos / claves.length;
  const nums = claves.filter(esNumero);
  if (nums.length) {
    if (nums.every((n) => mias.has(n))) return "si";
    if ([...mias].some((w) => esNumero(w) && !todas.includes(w))) return "no"; // dijo otra cifra o fecha
    return aciertos ? "duda" : "no";
  }
  return parte >= 0.6 ? "si" : parte >= 0.3 ? "duda" : "no";
}

export function createRepasoVoz({ db, repaso, escenas = null, audit = null, zona = ZONA, now = () => Date.now() }) {
  const leer = async (userId) => {
    const r = await get(db, "SELECT value FROM settings WHERE user_id=? AND key=?", [userId, KEY]);
    try { return r ? JSON.parse(r.value) : null; } catch { return null; }
  };
  const guardar = (userId, s) => run(db, "INSERT INTO settings (user_id, key, value, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value",
    [userId, KEY, JSON.stringify({ ...s, at: now() }), now()]);
  const cerrar = (userId) => run(db, "DELETE FROM settings WHERE user_id=? AND key=?", [userId, KEY]);
  const salida = (reply) => ({ status: "repaso", private: true, reply, guardar: GUARDADO });

  const esOrden = (text, p) => ORDEN.test(p) || detectDirect(text).direct || !!(parseEscolarIntent(text) || parseRepasoIntent(text)
    || parseNavIntent(text) || parseJuegoIntent(text) || parseMusicIntent(text) || parsePhoneIntent(text) || parsePcIntent(text)
    || parseRecordatorio(text, now(), zona) || escenas?.detectar(text));
  const nota = (s) => (s.total ? `Sacó ${s.bien} de ${s.total}, señor.` : "Terminamos, señor.");
  const tarjeta = async (userId, id) => (await repaso.tarjetas(userId)).find((t) => t.id === id);

  async function empezar(userId, materia) {
    await cerrar(userId);
    const lista = await repaso.pendientes(userId, materia);
    if (!lista.length) {
      try { await repaso.repasar(userId, materia); }
      catch (e) { if (!e?.error) throw e; return salida(e.mensaje); }
      return salida(PREPARANDO(materia));
    }
    const cola = lista.slice(0, MAX_PREGUNTAS).map((t) => t.id);
    await guardar(userId, { cola, vistas: [], bien: 0, total: 0, duda: false });
    await audit?.log({ userId, action: "repaso.voz", detail: "empezar" });
    return salida(`Vamos con ${materia}, señor: ${cola.length === 1 ? "una pregunta" : `${cola.length} preguntas`}. ${lista[0].pregunta}`);
  }

  // Anota la actual y pasa a la siguiente. La nota cuenta el primer intento; la fallada vuelve una vez, al final.
  async function anotar(userId, s, sabia, antes) {
    const id = s.cola.shift();
    await repaso.responder(userId, id, sabia);
    if (!s.vistas.includes(id)) {
      s.vistas.push(id);
      s.total++;
      if (sabia) s.bien++;
      else s.cola.push(id);
    }
    s.duda = false;
    while (s.cola.length) {
      const t = await tarjeta(userId, s.cola[0]);
      if (t) { await guardar(userId, s); return salida(`${antes} ${t.pregunta}`); }
      s.cola.shift();
    }
    await cerrar(userId);
    return salida(`${antes} ${nota(s)}`);
  }

  // La frase dentro de una sesión. null = no es del repaso (se cierra y sigue su camino).
  async function contestar(userId, s, t, text, p) {
    const respuesta = sinPunto(t.respuesta);
    const confirmar = `La respuesta es: ${respuesta}. ¿Cuenta como correcta, señor?`;
    const era = `La respuesta era: ${respuesta}.`;
    if (FIN.test(p)) { await cerrar(userId); return salida(nota(s)); }
    if (REPETIR.test(p)) { await guardar(userId, s); return salida(s.duda ? confirmar : t.pregunta); }
    if (s.duda) {
      if (SI.test(p)) return anotar(userId, s, true, "Anotada como correcta.");
      if (NO.test(p) || PASAR.test(p)) return anotar(userId, s, false, "Anotada como fallada.");
    }
    if (PASAR.test(p) || REVELAR.test(p)) return anotar(userId, s, false, era);

    const exacta = !!p && palabras(text).join(" ") === palabras(t.respuesta).join(" ");
    if (!exacta && (!p || esOrden(text, p) || p.split(" ").length > t.respuesta.split(/\s+/).length * 2 + 8)) {
      await cerrar(userId);
      return null;
    }
    if (s.duda) { await guardar(userId, s); return salida("¿Cuenta como correcta, señor? Dígame sí o no."); }
    const nivel = exacta ? "si" : evaluar(text, t.respuesta, t.pregunta);
    if (nivel === "duda") { await guardar(userId, { ...s, duda: true }); return salida(confirmar); }
    return anotar(userId, s, nivel === "si", nivel === "si" ? "Correcto, señor." : `No, señor. ${era}`);
  }

  async function intent({ userId, text, chatSolo = false, source = "texto" }) {
    if (chatSolo) return null; // modo Chat: no se ejecutan acciones
    const p = plano(text).replace(/^(?:(?:oye|hey) )?(?:jarvis )?(?:(?:por favor|porfa) )?/, "").replace(/(?: (?:por favor|porfa|jarvis))+$/, "");
    const fuera = source === "atajo" || source === "telegram"; // solo web y PC
    const materia = EMPEZAR.exec(p)?.[1];
    if (materia && (await repaso.conocida(userId, materia))) return fuera ? salida(FUERA) : empezar(userId, materia);
    if (fuera) return null;

    const s = await leer(userId);
    if (!s) return null;
    const t = now() - s.at <= CADUCA_MS ? await tarjeta(userId, s.cola?.[0]) : null;
    if (!t) { await cerrar(userId); return null; }
    const out = await contestar(userId, s, t, text, p);
    return out && { ...out, guardarUsuario: "(Respuesta de repaso.)" }; // lo que él contesta tampoco se guarda
  }

  return { intent };
}
