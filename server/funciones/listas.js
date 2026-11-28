// Listas habladas ("lista de compras", "lista del colegio"), sin modelo. Se guardan en `listas_items`.
import { all, run } from "../db/client.js";
import { limpiar, plegar } from "./comun.js";

const VERBO_PONER = "anota(?:me)?|agrega(?:me)?|anade(?:me)?|apunta(?:me)?|suma(?:me)?|pon(?:me)?|mete(?:me)?";
const VERBO_QUITAR = "borra(?:me)?|borrar|elimina(?:me)?|eliminar|quita(?:me)?|saca(?:me)?|tacha(?:me)?";
// Nombre opcional tras "lista": "de compras", "del colegio", "para el cumpleaños".
const LISTA = "(?:la |mi )?lista(?: (?:del?|para)(?: (?:el|la|los|las|mi))?(?: ([a-z0-9]+(?: [a-z0-9]+){0,2}))?)?";
const PONER = new RegExp(`^(${VERBO_PONER}) (.+?) (?:en|a) ${LISTA}$`);
const VACIAR = new RegExp(`^(?:(?:vacia(?:me)?|vaciar|limpia(?:me)?|${VERBO_QUITAR})(?: todo(?: de| en)?| toda)?|(?:borra|elimina|quita) todo lo (?:de|que hay en)) ${LISTA}$`);
const QUITAR = new RegExp(`^(?:${VERBO_QUITAR}) (.+?) (?:de|en) ${LISTA}$`);
const VER = new RegExp(`^(?:(que (?:hay|tengo|anote|falta|queda|esta anotado) en )|((?:muestra|muestrame|dime|lee|leeme|ver|revisa) ))?${LISTA}$`);

// Música, Classroom y calendario son de otros módulos.
const AJENO = /\b(?:reproduccion|playlist|cancion(?:es)?|spotify|youtube|classroom)\b|\b(?:en|al) (?:el |mi )?calendario\b/;
const NOMBRE_AJENO = /\b(?:musica|notas?|recordatorios?|rutinas?|espera)\b/;
const ITEM_AJENO = /^(?:(?:un|una|el|la|otro|otra) )?(?:nota|recordatorio|aviso)\b|^(?:eso|esto|aquello|lo)$/;
const HABITUALES = ["compras", "supermercado", "colegio"];

const canon = (s) => (!s || /^compras?$/.test(s) ? "compras" : s);
const deLista = (n) => (n === "colegio" || n === "supermercado" ? `del ${n}` : `de ${n}`);

// Separa por "," e "y" ("2,5 kilos" no se parte).
const separar = (s) => s.split(/\s*(?:;|,(?!\d)|(?<!\d),)\s*|\s+(?:y|e)\s+/i)
  .map((x) => x.replace(/^(?:y|e)\s+/i, "").replace(/^[\s:.-]+|[\s:.-]+$/g, "").slice(0, 80)).filter(Boolean).slice(0, 20);
const enumerar = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} y ${l.at(-1)}` : l[0]);

// conocidas = listas que ya tienen cosas. null: la frase no es de listas.
export function parseListas(text, conocidas = []) {
  const { orig, p } = limpiar(text);
  if (!orig || orig.length > 300 || !/\blista\b/.test(p) || AJENO.test(p)) return null;
  // El nombre sale del texto original para conservar tildes y eñes.
  const nombre = (s) => {
    if (!s) return "compras";
    const i = p.lastIndexOf(s);
    return canon(orig.slice(i, i + s.length).toLowerCase());
  };
  const ajeno = (s) => !!s && NOMBRE_AJENO.test(s);
  // Los ítems van entre el verbo y "en/a/de la lista".
  const items = (s) => {
    const i = p.indexOf(` ${s} `) + 1;
    const l = separar(orig.slice(i, i + s.length));
    return l.length && !l.some((x) => ITEM_AJENO.test(plegar(x))) ? l : null;
  };
  let m;
  if ((m = PONER.exec(p))) {
    const [, verbo, que, lista] = m;
    // "pon X en la lista" a secas puede ser la cola de música.
    if (ajeno(lista) || (!lista && /^(?:pon|mete)/.test(verbo))) return null;
    const l = items(que);
    return l && { op: "poner", lista: nombre(lista), items: l };
  }
  if ((m = VACIAR.exec(p))) return ajeno(m[1]) ? null : { op: "vaciar", lista: nombre(m[1]) };
  if ((m = QUITAR.exec(p))) {
    const [, que, lista] = m;
    if (ajeno(lista)) return null;
    if (que === "todo") return { op: "vaciar", lista: nombre(lista) };
    const l = items(que);
    return l && { op: "quitar", lista: nombre(lista), items: l };
  }
  if ((m = VER.exec(p))) {
    const [, que, dime, lista] = m;
    if (ajeno(lista)) return null;
    // "dime la lista de los reyes de España" es una pregunta: solo listas conocidas.
    if (!que && lista && !HABITUALES.includes(canon(lista)) && !conocidas.map(plegar).includes(canon(lista))) return null;
    // Sin verbo solo vale "mi lista".
    if (!que && !dime && !/^mi /.test(p)) return null;
    return { op: "ver", lista: nombre(lista) };
  }
  return null;
}

export function createListas({ db, audit = null, now }) {
  const filas = (userId) => all(db, "SELECT id, lista, texto FROM listas_items WHERE user_id=? AND hecho=0 ORDER BY id", [userId]);
  const borrar = async (userId, fuera) => { for (const r of fuera) await run(db, "DELETE FROM listas_items WHERE id=? AND user_id=?", [r.id, userId]); };

  return {
    async intent(userId, text) {
      if (!/lista/i.test(String(text ?? ""))) return null;
      const todas = await filas(userId);
      const i = parseListas(text, [...new Set(todas.map((r) => r.lista))]);
      if (!i) return null;
      const igual = (a, b) => plegar(a) === plegar(b);
      const de = todas.filter((r) => igual(r.lista, i.lista));
      const lista = de[0]?.lista ?? i.lista, titulo = `la lista ${deLista(lista)}`;

      if (i.op === "poner") {
        const nuevos = i.items.filter((x, n) => !de.some((r) => igual(r.texto, x)) && i.items.findIndex((y) => igual(x, y)) === n);
        if (!nuevos.length) return `Eso ya estaba en ${titulo}, señor.`;
        for (const x of nuevos) await run(db, "INSERT INTO listas_items (user_id, lista, texto, creado) VALUES (?,?,?,?)", [userId, lista, x, now()]);
        await audit?.log({ userId, action: "lista.anotada", detail: `${nuevos.length}` });
        return `Anotado en ${titulo}, señor: ${enumerar(nuevos)}.`;
      }
      if (!de.length) return `No hay nada en ${titulo}, señor.`;
      if (i.op === "ver") return `En ${titulo}, señor: ${enumerar(de.map((r) => r.texto))}.`;
      if (i.op === "vaciar") {
        await borrar(userId, de);
        await audit?.log({ userId, action: "lista.vaciada", detail: `${de.length}` });
        return `Vacié ${titulo}, señor.`;
      }
      const fuera = de.filter((r) => i.items.some((x) => igual(r.texto, x)));
      const faltan = i.items.filter((x) => !de.some((r) => igual(r.texto, x)));
      if (!fuera.length) return `No encuentro ${enumerar(faltan)} en ${titulo}, señor.`;
      await borrar(userId, fuera);
      await audit?.log({ userId, action: "lista.borrado", detail: `${fuera.length}` });
      return `Borré ${enumerar(fuera.map((r) => r.texto))} de ${titulo}, señor.${faltan.length ? ` No encontré ${enumerar(faltan)}.` : ""}`;
    },
  };
}
