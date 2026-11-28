// Mesada y gastos en pesos chilenos enteros, sin modelo (docs/FUNCIONES.md). Tabla `gastos`; la mesada va en settings.
// Saldo = ingresos (incluidas las mesadas ya sumadas) - gastos.
import { all, get, run } from "../db/client.js";
import { limpiar, local, sumarDias, diaSemana, instante, DIAS, DIA, ZONA } from "./comun.js";

const KEY = "mesada";
const MAXIMO = 100_000_000;

const NUMEROS = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400,
  quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};
const UNIDADES = { luca: 1000, lucas: 1000, luka: 1000, lukas: 1000, quina: 5000, quinas: 5000, gamba: 100, gambas: 100 };

// Monto al comienzo de `s` (texto plegado): { monto, resto } o null.
// Un número suelto menor que 100 y sin "$", "pesos", "mil", "lucas"... no es dinero.
export function leerMonto(s) {
  const t = String(s).replace(/^\$ ?/, "$").split(" ");
  let i = 0, total = 0, n = null, marca = false;
  const cifra = /^(\$)?(\d{1,3}(?:\.\d{3})+|\d+)$/.exec(t[0]);
  if (cifra) { n = Number(cifra[2].replaceAll(".", "")); marca = !!cifra[1]; i = 1; }
  for (; i < t.length; i++) {
    if (Object.hasOwn(NUMEROS, t[i]) && !(cifra && !total)) n = (n ?? 0) + NUMEROS[t[i]];
    else if (t[i] === "y" && n != null && Object.hasOwn(NUMEROS, t[i + 1] ?? "")) continue;
    else if (t[i] === "mil" && !total) { total = (n ?? 1) * 1000; n = null; marca = true; }
    else break;
  }
  let monto = total + (n ?? 0);
  if (Object.hasOwn(UNIDADES, t[i] ?? "")) { monto = (monto || 1) * UNIDADES[t[i]]; marca = true; i++; }
  if (t[i] === "de" && t[i + 1] === "pesos") i++;
  if (t[i] === "pesos" || t[i] === "peso") { marca = true; i++; }
  if (!Number.isInteger(monto) || monto < 1 || monto > MAXIMO || (!marca && monto < 100)) return null;
  return { monto, resto: t.slice(i).join(" ") };
}

const NO_ES_DINERO = /\b(horas?|minutos?|segundos?|tiempo|bateria|datos|megas|gigas)\b/;
const GASTO = /^(?:(hoy|ayer) )?(?:(?:me )?gaste|(?:anota|anotame|agrega|agregame|registra) un gasto de) (.+)$/;
const INGRESO = /^(?:(hoy|ayer) )?(?:me (?:dieron|regalaron|pagaron|pasaron)|recibi|(?:anota|anotame|agrega|agregame|registra) un ingreso de) (.+)$/;
const LLEGO = /^(?:(hoy|ayer) )?(?:ya )?(?:me (?:llego|dieron|pagaron|depositaron|pasaron)|recibi) (?:la |mi )mesada$/;
const FIJAR = /^(?:mi mesada (?:es|son|ahora es)(?: de)?|(?:me dan|me van a dar)(?= .*\bmesada\b)|(?:anota|configura|fija|pon|cambia) (?:mi |la )mesada (?:de|en|a)) (.+)$/;
const QUITAR = /^(?:(?:borra|elimina|quita|cancela) (?:mi |la )mesada|ya no (?:me dan|tengo) mesada)$/;
const SALDO = /^(?:cuanto (?:(?:dinero|plata) )?me queda(?: de (?:plata|dinero|(?:la |mi )?mesada))?|cuanta plata me queda|cuanto (?:dinero|plata) tengo|cuanta plata tengo|(?:cual es |dime )?mi saldo(?: de (?:la )?mesada)?)$/;
const GASTADO = /^cuanto (?:(?:dinero|plata) )?(?:(?:me )?gaste|he gastado|llevo gastado)(?: (hoy|ayer|esta semana|este mes))?$/;
const BORRAR = /^(?:borra|borrar|elimina|eliminar|quita) (?:el |mi )?ultimo (gasto|ingreso)$/;

const DIA_SEMANA = /\b(?:los|cada|el) (lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)\b/;
const NOMBRES = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

// "10 mil cada semana los viernes", "20 lucas al mes el 5". Sin día no se suma sola.
function parseFijar(s) {
  const m = leerMonto(s);
  if (!m) return null;
  let r = ` ${m.resto} `.replace(/ de mesada | de la mesada /, " ").trim();
  let cada = null, dia = null, x;
  if ((x = DIA_SEMANA.exec(r))) { cada = "semana"; dia = NOMBRES.indexOf(x[1].replace(/(sabado|domingo)s/, "$1")); r = r.replace(x[0], ""); }
  else if ((x = /\b(?:el|los|cada)(?: dia)? (\d{1,2})(?: de cada mes)?\b/.exec(r)) && +x[1] >= 1 && +x[1] <= 31) { cada = "mes"; dia = +x[1]; r = r.replace(x[0], ""); }
  const periodo = /\b(?:(?:a la|por|cada|todas las) semanas?|semanal(?:es|mente)?|(?:al|por|cada|todos los) mes(?:es)?|mensual(?:es|mente)?)\b/.exec(r);
  if (periodo) {
    const p = /seman/.test(periodo[0]) ? "semana" : "mes";
    if (cada && cada !== p) return null;
    cada = p;
    r = r.replace(periodo[0], "");
  }
  return r.trim() ? null : { op: "fijar", monto: m.monto, cada, dia };
}

// null = la frase no es de la mesada.
export function parseMesada(text) {
  const { orig, p } = limpiar(text);
  if (!orig || orig.length > 160 || NO_ES_DINERO.test(p)) return null;
  let m;
  if (SALDO.test(p)) return { op: "saldo" };
  if ((m = GASTADO.exec(p))) return { op: "gastado", periodo: m[1] ?? "esta semana" };
  if ((m = BORRAR.exec(p))) return { op: "borrar", tipo: m[1] };
  if (QUITAR.test(p)) return { op: "quitar" };
  if ((m = LLEGO.exec(p))) return { op: "llego", ayer: m[1] === "ayer" };
  if ((m = FIJAR.exec(p))) return parseFijar(m[1]);
  const tipo = GASTO.test(p) ? "gasto" : INGRESO.test(p) ? "ingreso" : null;
  if (!tipo) return null;
  m = (tipo === "gasto" ? GASTO : INGRESO).exec(p);
  const v = leerMonto(m[2]);
  if (!v) return null;
  let resto = v.resto, ayer = m[1] === "ayer";
  const fin = /(?:^| )(hoy|ayer)$/.exec(resto);
  if (fin) { ayer = fin[1] === "ayer"; resto = resto.slice(0, fin.index); }
  const det = /^(?:(?:en|de|por|para) |(?=comprando ))(.+)$/.exec(resto);
  if (resto && !det) return null;
  // "me dieron 100 puntos en la prueba" no es dinero.
  if (det && tipo === "ingreso" && /\b(nota|prueba|control|puntos?|tareas?|decimas?)\b/.test(det[1])) return null;
  // El detalle sale del texto original para conservar tildes.
  const detalle = det ? orig.substr(p.lastIndexOf(det[1]), det[1].length) : "";
  return { op: "anotar", tipo, monto: v.monto, detalle, ayer };
}

export const pesos = (n) => `${n < 0 ? "-" : ""}$${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

const diasDelMes = (dia) => new Date(Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7), 0)).getUTCDate();
const toca = (c, dia) => (c.cada === "semana" ? diaSemana(dia) === c.dia : +dia.slice(8) === Math.min(c.dia, diasDelMes(dia)));
const automatica = (c) => !!c?.cada && c.dia != null;
const cuandoToca = (c) => (c.cada === "semana" ? `cada ${DIAS[c.dia]}` : `el día ${c.dia} de cada mes`);

export function createMesada({ db, audit = null, zona = ZONA, now }) {
  async function config(userId) {
    const f = await get(db, "SELECT value, created_at FROM settings WHERE user_id=? AND key=?", [userId, KEY]);
    try { return f ? { ...JSON.parse(f.value), desde: Number(f.created_at) } : null; } catch { return null; }
  }
  const insertar = (userId, monto, detalle, tipo, creado) =>
    run(db, "INSERT INTO gastos (user_id, monto, detalle, tipo, creado) VALUES (?,?,?,?,?)", [userId, monto, detalle, tipo, creado]);

  // Suma las mesadas que vencieron desde la última vez. settings.created_at marca hasta dónde se sumó.
  async function acumular(userId) {
    const c = await config(userId);
    if (!automatica(c)) return;
    const hoy = local(now(), zona).dia, vencidas = [];
    for (let d = sumarDias(local(c.desde, zona).dia, 1); d <= hoy; d = sumarDias(d, 1)) if (toca(c, d)) vencidas.push(instante(d, 12, 0, zona));
    if (!vencidas.length) return;
    // Solo suma quien logra mover la marca: dos pedidos a la vez no la duplican.
    const r = await run(db, "UPDATE settings SET created_at=? WHERE user_id=? AND key=? AND created_at=?", [vencidas.at(-1), userId, KEY, c.desde]);
    if (!r.changes) return;
    for (const t of vencidas) await insertar(userId, c.monto, "mesada", "ingreso", t);
  }

  async function saldo(userId) {
    const f = await get(db, "SELECT COALESCE(SUM(CASE WHEN tipo='ingreso' THEN monto ELSE -monto END), 0) AS s, COUNT(*) AS n FROM gastos WHERE user_id=?", [userId]);
    return { s: Number(f.s), n: Number(f.n) };
  }
  const quedan = async (userId) => { const { s } = await saldo(userId); return s < 0 ? `Va en ${pesos(s)}.` : `Le quedan ${pesos(s)}.`; };

  async function atender(userId, i) {
    await acumular(userId);
    const hoy = local(now(), zona).dia;
    const creado = i.ayer ? now() - DIA : now();
    if (i.op === "anotar" || i.op === "llego") {
      const c = await config(userId);
      const esMesada = i.op === "llego" || (i.tipo === "ingreso" && /^(?:la |mi )?mesada$/i.test(i.detalle));
      if (esMesada && automatica(c) && (i.op === "llego" || i.monto === c.monto)) {
        const ya = await get(db, "SELECT id FROM gastos WHERE user_id=? AND tipo='ingreso' AND detalle='mesada' AND creado > ?", [userId, creado - 6 * DIA]);
        if (ya) return `Esa mesada ya está sumada, señor. ${await quedan(userId)}`;
      }
      const monto = i.op === "llego" ? c?.monto : i.monto;
      if (!monto) return "No sé de cuánto es su mesada, señor. Dígame, por ejemplo, «me dieron 10 mil de mesada».";
      const tipo = i.op === "llego" ? "ingreso" : i.tipo;
      const detalle = esMesada ? "mesada" : i.detalle;
      await insertar(userId, monto, detalle, tipo, creado);
      await audit?.log({ userId, action: `mesada.${tipo}`, detail: "" });
      return `Anotado, señor: ${tipo === "gasto" ? "gasto" : "ingreso"} de ${pesos(monto)}${detalle ? ` (${detalle})` : ""}. ${await quedan(userId)}`;
    }
    if (i.op === "fijar") {
      const value = JSON.stringify({ monto: i.monto, cada: i.cada, dia: i.dia });
      await run(db, "INSERT INTO settings (user_id, key, value, created_at) VALUES (?,?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET value=excluded.value, created_at=excluded.created_at", [userId, KEY, value, now()]);
      await audit?.log({ userId, action: "mesada.fijada", detail: "" });
      return automatica(i)
        ? `Guardado, señor: ${pesos(i.monto)} de mesada, se suma sola ${cuandoToca(i)}, desde la próxima. Si la de hoy ya llegó, dígame «me llegó la mesada».`
        : `Guardado, señor: mesada de ${pesos(i.monto)}. No se suma sola: cuando llegue, dígame «me llegó la mesada», o deme también el día.`;
    }
    if (i.op === "quitar") {
      const r = await run(db, "DELETE FROM settings WHERE user_id=? AND key=?", [userId, KEY]);
      return r.changes ? "Quité la mesada, señor. Lo ya anotado se mantiene." : "No tenía mesada guardada, señor.";
    }
    if (i.op === "borrar") {
      const f = await get(db, "SELECT id, monto, detalle FROM gastos WHERE user_id=? AND tipo=? ORDER BY id DESC LIMIT 1", [userId, i.tipo]);
      if (!f) return `No tiene ningún ${i.tipo} anotado, señor.`;
      await run(db, "DELETE FROM gastos WHERE id=? AND user_id=?", [f.id, userId]);
      await audit?.log({ userId, action: "mesada.borrado", detail: "" });
      return `Borré el último ${i.tipo}, señor: ${pesos(Number(f.monto))}${f.detalle ? ` (${f.detalle})` : ""}. ${await quedan(userId)}`;
    }
    if (i.op === "gastado") {
      const desde = i.periodo === "hoy" ? hoy : i.periodo === "ayer" ? sumarDias(hoy, -1)
        : i.periodo === "este mes" ? `${hoy.slice(0, 8)}01` : sumarDias(hoy, -((diaSemana(hoy) + 6) % 7));
      const hasta = i.periodo === "ayer" ? hoy : sumarDias(hoy, 1);
      const filas = await all(db, "SELECT monto FROM gastos WHERE user_id=? AND tipo='gasto' AND creado>=? AND creado<?", [userId, instante(desde, 0, 0, zona), instante(hasta, 0, 0, zona)]);
      if (!filas.length) return `No tiene gastos anotados ${i.periodo}, señor.`;
      return `${i.periodo.replace(/^./, (x) => x.toUpperCase())} gastó ${pesos(filas.reduce((s, f) => s + Number(f.monto), 0))}, señor (${filas.length} ${filas.length === 1 ? "gasto" : "gastos"}).`;
    }
    const { s, n } = await saldo(userId);
    if (!n) return "No tengo movimientos anotados, señor. Dígame, por ejemplo, «me dieron 10 mil» o «gasté dos lucas en micro».";
    return s < 0 ? `Va en ${pesos(s)}, señor: ha gastado más de lo anotado como ingreso.` : `Le quedan ${pesos(s)}, señor.`;
  }

  return { atender };
}
