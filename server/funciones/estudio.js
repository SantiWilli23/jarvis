// Modo estudio sin modelo: sesiones con minutos o pomodoro (25+5), cuenta regresiva y racha. El aviso del final es un
// recordatorio normal (lo entrega server/cron.js). Tabla `estudio_sesiones`; estado: activa | completa | cancelada.
import { Router } from "express";
import { all, get, run } from "../db/client.js";
import { limpiar, local, sumarDias, ZONA } from "./comun.js";
import { bonito } from "./notas.js";

const MIN = 60_000;
const MAX_MIN = 240;
const ESCENA_MIN = 50;
const NUM = { cinco: 5, diez: 10, quince: 15, veinte: 20, veinticinco: 25, treinta: 30, "treinta y cinco": 35, cuarenta: 40, "cuarenta y cinco": 45, cincuenta: 50, sesenta: 60, noventa: 90 };
const N = `(\\d{1,3}|${Object.keys(NUM).sort((a, b) => b.length - a.length).join("|")})`;
const MINUTOS = "(?:minutos?|min)";
const RAMO = "([a-z]+(?: [a-z]+){0,2}?)";
// Delante de los minutos solo ramos conocidos; detrás, "de <lo que sea>".
const ANTES = "(?: (?:de )?(matematicas?|mates?|lenguaje|historia|ingles|fisica|quimica|biologia|ciencias|filosofia|musica|artes|tecnologia|religion|frances|aleman|economia|computacion))?";
const DESPUES = `(?: (?:de|para) (?:(?:el|la) )?${RAMO})?`;
const PON = "(?:(?:inicia|iniciar|empieza|empezar|comienza|activa|pon|ponme|haz|hagamos) )?";
const INICIAR = new RegExp(`^(?:(?:(?:vamos|voy|quiero) )?a estudiar|quiero estudiar|estudiemos|${PON}(?:(?:el |un )?modo estudio|(?:una )?sesion de estudio))${ANTES}(?: (?:por|durante))? ${N} ${MINUTOS}${DESPUES}$`);
const POMODORO = new RegExp(`^${PON}(?:(?:un|el|otro) )?pomodoro${DESPUES}(?: (?:de |por )?${N} ${MINUTOS})?${DESPUES}$`);
const QUEDA = /^cuanto (?:tiempo )?(?:me )?(?:queda|falta)(?: (?:de|del|para terminar(?: de| el)?) (?:(?:el|la) )?(?:estudio|estudiar|pomodoro|sesion(?: de estudio)?))?$/;
const TERMINAR = /^(?:(?:ya )?(?:termine|acabe) (?:de estudiar|(?:el|mi) (?:estudio|pomodoro)|la sesion de estudio)|(?:termina|finaliza) (?:(?:el|mi) (?:estudio|pomodoro)|(?:la |mi )?sesion de estudio))$/;
const CANCELAR = /^(?:cancela|cancelar|anula|deten) (?:(?:el|mi) (?:estudio|pomodoro|modo estudio)|(?:la |mi )?sesion de estudio)$/;
const RACHA = /^(?:(?:(?:cual es|como va|dime|cuanta es) )?mi racha(?: de estudio)?|(?:que|cuanta) racha (?:de estudio )?(?:llevo|tengo))$/;

// { op: "iniciar"|"queda"|"terminar"|"cancelar"|"racha", ... } o null. "a estudiar" a secas es de la escena.
export function parseEstudio(text) {
  const { orig, p } = limpiar(text);
  if (!orig || orig.length > 120) return null;
  if (QUEDA.test(p)) return { op: "queda" };
  if (TERMINAR.test(p)) return { op: "terminar" };
  if (CANCELAR.test(p)) return { op: "cancelar" };
  if (RACHA.test(p)) return { op: "racha" };
  let m, minutos, ramo, pomodoro = false;
  if ((m = POMODORO.exec(p))) [pomodoro, ramo, minutos] = [true, m[1] || m[3], m[2] ? NUM[m[2]] ?? Number(m[2]) : 25];
  else if ((m = INICIAR.exec(p))) [ramo, minutos] = [m[1] || m[3], NUM[m[2]] ?? Number(m[2])];
  else return null;
  if (!(minutos >= 1 && minutos <= MAX_MIN)) return null;
  // El ramo se toma del texto original para conservar tildes.
  const materia = ramo ? bonito(orig.slice(p.lastIndexOf(ramo), p.lastIndexOf(ramo) + ramo.length)) : null;
  return { op: "iniciar", minutos, materia, pomodoro };
}

const cuantos = (n, uno) => `${n} ${n === 1 ? uno : `${uno}s`}`;

export function createEstudio({ db, pc = null, audit = null, zona = ZONA, now = () => Date.now() }) {
  // Lo que ya llegó a su fin cuenta como completo (no hace falta un reloj aparte).
  const cerrarVencidas = (userId) => run(db, "UPDATE estudio_sesiones SET estado='completa' WHERE user_id=? AND estado='activa' AND fin<=?", [userId, now()]);
  async function activa(userId) {
    await cerrarVencidas(userId);
    return get(db, "SELECT * FROM estudio_sesiones WHERE user_id=? AND estado='activa' ORDER BY id DESC LIMIT 1", [userId]);
  }

  // Días seguidos (hora de Chile) con al menos una sesión completa; hoy sin sesión todavía no la corta.
  async function racha(userId) {
    await cerrarVencidas(userId);
    const dias = new Set((await all(db, "SELECT fin FROM estudio_sesiones WHERE user_id=? AND estado='completa'", [userId])).map((r) => local(Number(r.fin), zona).dia));
    let dia = local(now(), zona).dia, n = 0;
    if (!dias.has(dia)) dia = sumarDias(dia, -1);
    for (; dias.has(dia); dia = sumarDias(dia, -1)) n++;
    return n;
  }
  const textoRacha = async (userId) => {
    const n = await racha(userId);
    return n ? `Su racha es de ${cuantos(n, "día")} de estudio, señor.` : "Todavía no tiene racha, señor.";
  };

  // Quita el aviso pendiente y cierra la sesión con el estado dado.
  async function cerrar(userId, s, estado, minutos = Number(s.minutos)) {
    if (s.reminder_id != null) await run(db, "DELETE FROM reminders WHERE id=? AND user_id=? AND done=0", [s.reminder_id, userId]);
    await run(db, "UPDATE estudio_sesiones SET estado=?, minutos=?, fin=? WHERE id=? AND user_id=?", [estado, minutos, Math.min(now(), Number(s.fin)), s.id, userId]);
  }

  async function iniciar(userId, { minutos, materia = null }, { source = "web", conversationId = null, deviceId = null } = {}) {
    const antes = await activa(userId);
    if (antes) await cerrar(userId, antes, "cancelada");
    const inicio = now(), fin = inicio + minutos * MIN;
    const aviso = await run(db, "INSERT INTO reminders (user_id, text, due_at, created_at) VALUES (?,?,?,?)",
      [userId, `Descanso, señor: lleva ${cuantos(minutos, "minuto")}`, fin, inicio]);
    await run(db, "INSERT INTO estudio_sesiones (user_id, materia, minutos, inicio, fin, estado, reminder_id) VALUES (?,?,?,?,?,'activa',?)",
      [userId, materia, minutos, inicio, fin, aviso.id]);
    await audit?.log({ userId, action: "estudio.iniciado", detail: "" });
    // Con el PC apagado la cola responde pc_apagado y no guarda nada; con el freno puesto tampoco.
    try { await pc?.create({ userId, action: "temporizador", params: { minutos, texto: "Descanso, señor" }, source, conversationId, deviceId }); }
    catch (e) { console.error("[estudio] temporizador", e?.message); }
    return !!antes;
  }

  // null = "¿cuánto me queda?" sin sesión en marcha: no es de aquí.
  async function atender(userId, i, ctx = {}) {
    if (i.op === "iniciar") {
      const habia = await iniciar(userId, i, ctx);
      const reply = `${habia ? "Dejé la sesión anterior. " : ""}A estudiar${i.materia ? ` ${i.materia}` : ""}, señor: ${cuantos(i.minutos, "minuto")}.${i.pomodoro ? " Después, 5 de descanso." : " Le aviso al terminar."}`;
      return { reply, temporizador_min: i.minutos };
    }
    if (i.op === "racha") return { reply: await textoRacha(userId) };
    const s = await activa(userId);
    if (!s) return i.op === "queda" ? null : { reply: "No hay una sesión de estudio en marcha, señor." };
    if (i.op === "queda") return { reply: `Le quedan ${cuantos(Math.ceil((Number(s.fin) - now()) / MIN), "minuto")} de estudio, señor.` };
    const hechos = Math.floor((now() - Number(s.inicio)) / MIN);
    if (i.op === "cancelar" || hechos < 1) {
      await cerrar(userId, s, "cancelada");
      await audit?.log({ userId, action: "estudio.cancelado", detail: "" });
      return { reply: "Sesión de estudio cancelada, señor." };
    }
    await cerrar(userId, s, "completa", hechos);
    await audit?.log({ userId, action: "estudio.terminado", detail: "" });
    return { reply: `Bien hecho, señor: ${cuantos(hechos, "minuto")} de estudio. ${await textoRacha(userId)}` };
  }

  // La escena "Modo estudio" registra 50 min (el temporizador del iPhone lo pone ella); si ya hay sesión, se respeta.
  async function alEscena(userId, ctx) {
    if (!(await activa(userId))) await iniciar(userId, { minutos: ESCENA_MIN }, ctx);
  }

  async function estado(userId) {
    const s = await activa(userId);
    return { sesion: s ? { materia: s.materia, minutos: Number(s.minutos), fin: Number(s.fin) } : null, racha: await racha(userId), ahora: now() };
  }

  function routes() {
    const r = Router();
    r.get("/", async (req, res, next) => {
      try { res.set("Cache-Control", "no-store").json(await estado(Number(req.user.id))); } catch (e) { next(e); }
    });
    return r;
  }

  return { atender, activa, racha, alEscena, estado, routes };
}
