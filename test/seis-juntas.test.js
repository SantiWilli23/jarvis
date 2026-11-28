// Las seis funciones juntas: cada frase la toma quien debe, las ajenas no las toma nadie, y sus enganches.
import test from "node:test";
import assert from "node:assert/strict";
import { memDb, clock } from "./helpers.js";
import { buildContext } from "../server/context.js";
import { createApp } from "../server/app.js";
import { run } from "../server/db/client.js";
import { createCrypto } from "../server/crypto.js";

async function levantar() {
  const { db } = await memDb();
  const ctx = await buildContext({ db, env: { OWNER_PASSWORD: "prueba-123", CONNECTIONS_KEY: "clave-de-prueba-larga-123" }, now: clock(Date.UTC(2026, 10, 6, 21, 0, 0)), webpush: null, providers: [],
    fetch: async () => { throw new Error("sin red en pruebas"); } });
  return { ctx, db, decir: (text) => ctx.chat.handle({ userId: ctx.ownerId, text }) };
}

test("reparto de frases entre las seis y frases ajenas", async () => {
  const { decir } = await levantar();
  for (const [frase, patron] of [
    ["anota cartulina en la lista del colegio", /cartulina/i],
    ["gasté 2.000 en el kiosco", /2\.000/],
    ["¿cuánto me queda?", /\$/],
    ["a estudiar 25 minutos", /25 minutos/],
    ["¿cuánto me queda?", /minutos/],
    ["el lunes tengo matemática de 8 a 9:30", /Guardado/],
    ["¿qué tengo que llevar mañana?", /lista del colegio: cartulina/],
    ["mis apuntes de química", /apuntes/i],
  ]) {
    const r = await decir(frase);
    assert.equal(r.status, "funcion", frase);
    assert.match(r.reply, patron, frase);
  }
  for (const frase of ["recuérdame cómo se hace una división", "me saqué una foto", "pon mi lista de reproducción",
    "gasté mucho tiempo", "qué tengo para mañana", "pregúntame cómo me fue", "cuánto me queda de batería"]) {
    const r = await decir(frase).catch(() => ({ status: "sin_modelo" }));
    assert.notEqual(r.status, "funcion", frase);
  }
});

test("foto del horario: sesión, tipo y aviso si no hay PC", async () => {
  const { ctx } = await levantar();
  const server = createApp(ctx).listen(0);
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/horario/foto`;
    const web = await ctx.sessions.create(ctx.ownerId, { kind: "web", name: "p" });
    const subir = (body, auth = true) => fetch(url, { method: "POST", body, headers: { "content-type": "image/jpeg", ...(auth ? { Authorization: `Bearer ${web.token}` } : {}) } });
    assert.equal((await subir(Buffer.from([255, 216, 255, 0]), false)).status, 401);
    assert.equal((await subir(Buffer.from("hola"))).status, 400);
    const r = await subir(Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(200), Buffer.from([255, 217])]));
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, "pc_apagado");
    assert.equal((await subir(Buffer.alloc(1_600_000))).status, 413);
  } finally { server.close(); }
});

test("qué llevar reservado no dice el contenido de la lista", async () => {
  const { ctx, db } = await levantar();
  await run(db, "INSERT INTO listas_items (user_id,lista,texto,hecho,creado) VALUES (?,?,?,0,0)", [ctx.ownerId, "colegio", "cartulina"]);
  const server = createApp(ctx).listen(0);
  try {
    const atajo = await ctx.sessions.create(ctx.ownerId, { kind: "shortcut", name: "a" });
    const r = await (await fetch(`http://127.0.0.1:${server.address().port}/api/shortcut`, { method: "POST", headers: { Authorization: `Bearer ${atajo.token}`, "content-type": "application/json" }, body: JSON.stringify({ text: "qué tengo que llevar mañana" }) })).json();
    assert.match(r.reply, /cosas que llevar/);
    assert.doesNotMatch(r.reply, /cartulina/);
  } finally { server.close(); }
});

test("los apuntes leídos son material del repaso de su materia", async () => {
  const { ctx, db } = await levantar();
  const crypto = createCrypto("clave-de-prueba-larga-123");
  const apunte = (materia, texto) => run(db, "INSERT INTO apuntes (user_id,materia,datos,estado,creado) VALUES (?,?,?,'listo',0)", [ctx.ownerId, materia, crypto.encrypt({ texto, explicacion: "" })]);
  await apunte("Química", "los gases nobles");
  await apunte("Historia", "la revolución");
  await ctx.agent.hello(ctx.ownerId, { version: "1", host: "x" });
  await ctx.chat.handle({ userId: ctx.ownerId, text: "pregúntame de química" });
  const server = createApp(ctx).listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const post = (ruta, token, body) => fetch(`${base}${ruta}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const web = (await post("/auth/login", "", { password: "prueba-123" })).token;
    const pc = (await post("/devices", web, { name: "pc", kind: "pc" })).token;
    const { task } = await post("/agent/textos/claim", pc, {});
    assert.match(task.texto, /gases nobles/);
    assert.doesNotMatch(task.texto, /revolución/);
  } finally { server.close(); }
});
