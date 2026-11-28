// Repaso por voz: sin red, sin modelo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContext } from "../server/context.js";
import { createDb, all, run } from "../server/db/client.js";
import { evaluar } from "../server/repaso-voz.js";
import { spy, clock } from "./helpers.js";

async function levantar() {
  const now = clock(Date.UTC(2026, 2, 2, 12));
  const ctx = await buildContext({ db: createDb({ url: ":memory:" }), env: { OWNER_PASSWORD: "prueba-123", CONNECTIONS_KEY: "clave-de-prueba-larga-123" }, now });
  const groq = spy("groq"); ctx.providers.groq = groq;
  const uid = ctx.ownerId;
  const tarjeta = (pregunta, respuesta) => run(ctx.db,
    "INSERT INTO repaso_items (user_id, datos, proximo, nivel, creado, actualizado) VALUES (?,?,?,0,?,?)",
    [uid, ctx.crypto.encrypt({ clase: "tarjeta", materia: "historia", pregunta, respuesta }), now(), now(), now()]);
  const di = (text, extra = {}) => ctx.chat.handle({ userId: uid, text, source: "voz", ...extra });
  const sesion = async () => (await all(ctx.db, "SELECT value FROM settings WHERE key='repaso_voz'")).length;
  return { ctx, now, groq, uid, tarjeta, di, sesion };
}
const tres = async (x) => {
  await x.tarjeta("¿En qué año fue la revolución secreta?", "En 1789");
  await x.tarjeta("¿Capital reservada de Francia?", "La capital es París");
  await x.tarjeta("¿Quién pintó el cuadro oculto?", "Leonardo da Vinci");
};

test("corrección sin modelo: claves, números y zona gris", () => {
  assert.equal(evaluar("fue en 1.789", "En 1789"), "si");
  assert.equal(evaluar("en 1810", "En 1789"), "no");
  assert.equal(evaluar("son ocho", "8 planetas"), "si");
  assert.equal(evaluar("parís", "La capital es París", "¿Capital de Francia?"), "si");
  assert.equal(evaluar("leonardo", "Leonardo da Vinci"), "duda");
  assert.equal(evaluar("picasso", "Leonardo da Vinci"), "no");
  assert.equal(evaluar("las mitocondrias", "La mitocondria"), "si");
});

test("sesión completa: preguntas, fallada al final, nota y privacidad", async () => {
  const x = await levantar();
  await tres(x);
  const r = await x.di("Jarvis, pregúntame de historia");
  assert.deepEqual([r.status, r.private], ["repaso", true]);
  assert.match(r.reply, /3 preguntas\. ¿En qué año/);
  assert.match((await x.di("repite")).reply, /^¿En qué año/);
  const a = await x.di("1789");
  assert.match(a.reply, /^Correcto.*Capital reservada/);
  assert.equal(a.guardarUsuario, undefined);
  assert.match((await x.di("no sé")).reply, /La respuesta era: La capital es París\. ¿Quién pintó/);
  assert.match((await x.di("leonardo")).reply, /¿Cuenta como correcta/);
  assert.match((await x.di("sí")).reply, /correcta\. ¿Capital reservada/); // la fallada vuelve al final
  assert.match((await x.di("paso")).reply, /Sacó 2 de 3, señor/);
  assert.equal(await x.sesion(), 0);
  const volcado = JSON.stringify(await Promise.all(["messages", "audit_log", "settings"].map((t) => all(x.ctx.db, `SELECT * FROM ${t}`))));
  assert.ok(!/secreta|reservada|oculto|París|Vinci|leonardo|1789/.test(volcado));
  assert.equal(x.groq.calls, 0);
});

test("terminar, caducidad y salida por una orden o una frase larga", async () => {
  const x = await levantar();
  await tres(x);
  const empezar = async () => assert.match((await x.di("hazme preguntas de historia")).reply, /Vamos con historia/);
  await empezar();
  assert.match((await x.di("basta")).reply, /^Terminamos/);

  for (const frase of ["pon música", "apaga la linterna", "recuérdame mañana a las 8 llevar el libro", "abre el navegador", "freno",
    "oye una cosa que no tiene nada que ver con esto porque quiero contarte lo que me pasó hoy en la tarde en la plaza"]) {
    await empezar();
    const r = await x.di(frase);
    assert.notEqual(r.status, "repaso", frase);
    assert.equal(await x.sesion(), 0, frase);
  }

  await empezar();
  x.now.advance(5 * 60_000 + 1);
  assert.notEqual((await x.di("1789")).status, "repaso");
  assert.equal(await x.sesion(), 0);
});

test("Atajo y Telegram sin contenido, modo Chat, frases ajenas y sin tarjetas", async () => {
  const x = await levantar();
  await tres(x);
  for (const source of ["atajo", "telegram"]) assert.equal((await x.di("pregúntame de historia", { source })).reply, "Véalo en Jarvis, en Repaso, señor.");
  for (const f of ["pregúntame de lo que quieras", "pregúntame cómo estoy", "recuérdame cómo se hace una división"])
    assert.notEqual((await x.di(f)).status, "repaso", f);
  assert.equal(await x.sesion(), 0);
  assert.match((await x.di("pregúntame de biología")).reply, /PC está apagado/);
  await x.ctx.agent.hello(x.uid, { version: "1", host: "x" });
  assert.match((await x.di("pregúntame de biología")).reply, /Estoy preparando las preguntas.*'pregúntame de biologia'/);
  assert.equal((await all(x.ctx.db, "SELECT id FROM claude_textos")).length, 1);
});
