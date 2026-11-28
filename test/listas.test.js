import test from "node:test";
import assert from "node:assert/strict";
import { memDb, clock, spy } from "./helpers.js";
import { buildContext } from "../server/context.js";
import { initSchema } from "../server/db/index.js";
import { all } from "../server/db/client.js";
import { parseListas } from "../server/funciones/listas.js";

test("listas: frases", () => {
  const casos = [
    ["anota cartulina en la lista de compras", { op: "poner", lista: "compras", items: ["cartulina"] }],
    ["Jarvis, agrega pegamento y tijeras a la lista del colegio", { op: "poner", lista: "colegio", items: ["pegamento", "tijeras"] }],
    ["añade pan, leche e hilo a mi lista", { op: "poner", lista: "compras", items: ["pan", "leche", "hilo"] }],
    ["agrega globos a la lista para el cumpleaños", { op: "poner", lista: "cumpleaños", items: ["globos"] }],
    ["¿qué hay en la lista de compras?", { op: "ver", lista: "compras" }],
    ["muéstrame mi lista", { op: "ver", lista: "compras" }],
    ["borra cartulina de la lista", { op: "quitar", lista: "compras", items: ["cartulina"] }],
    ["vacía la lista de compras", { op: "vaciar", lista: "compras" }],
    ["borra la lista del colegio", { op: "vaciar", lista: "colegio" }],
    ["borra todo de la lista", { op: "vaciar", lista: "compras" }],
  ];
  for (const [frase, esperado] of casos) assert.deepEqual(parseListas(frase), esperado, frase);
});

test("listas: sin falsos positivos", () => {
  for (const f of [
    "recuérdame cómo se hace una división", "me saqué una foto", "pon mi lista de reproducción", "gasté mucho tiempo",
    "a estudiar", "qué tengo para mañana", "agrega esta canción a la lista", "pon Despacito en la lista",
    "agrega rock a mi lista de música", "borra la playlist", "qué hay en mi lista de spotify",
    "muéstrame la lista de tareas de Classroom", "dime la lista de los reyes de España", "anota una nota en la lista",
    "anota un recordatorio en la lista", "anota dentista en el calendario y en la lista", "ya estoy lista",
    "anota comprar pan", "haz una lista de ideas para el proyecto",
  ]) assert.equal(parseListas(f), null, f);
});

test("listas: por el chat, en privado, sin modelo y con migración repetible", async () => {
  const { db } = await memDb();
  const gemini = spy("gemini");
  const ctx = await buildContext({ db, env: { OWNER_PASSWORD: "prueba-123" }, now: clock(), webpush: null, providers: { gemini },
    fetch: async () => { throw new Error("sin red en pruebas"); } });
  const decir = (text, source) => ctx.chat.handle({ userId: ctx.ownerId, text, source });
  const r = await decir("anota cartulina y plumones en la lista de compras", "atajo");
  assert.equal(r.status, "funcion");
  assert.equal(r.private, true);
  assert.match((await decir("anota Cartulina en la lista de compras")).reply, /ya estaba/);
  await decir("agrega tijeras a la lista del colegio");
  assert.match((await decir("qué hay en la lista de compras")).reply, /cartulina y plumones/);
  assert.match((await decir("borra cartulina de la lista")).reply, /Borré cartulina/);
  assert.match((await decir("borra goma de la lista")).reply, /No encuentro goma/);
  assert.match((await decir("vacía la lista de compras")).reply, /Vacié/);
  assert.match((await decir("qué hay en la lista de compras")).reply, /No hay nada/);
  assert.match((await decir("qué hay en la lista del colegio")).reply, /tijeras/);
  await initSchema(db);
  await initSchema(db);
  assert.equal((await all(db, "SELECT id FROM listas_items")).length, 1);
  assert.ok((await all(db, "SELECT private FROM messages")).every((m) => Number(m.private) === 1));
  assert.equal(gemini.calls, 0);
});
