import test from "node:test";
import assert from "node:assert/strict";
import { memDb, clock } from "./helpers.js";
import { buildContext } from "../server/context.js";
import { createApp } from "../server/app.js";
import { all } from "../server/db/client.js";
import { initSchema } from "../server/db/index.js";
import { parseEstudio } from "../server/funciones/estudio.js";
import { reloj as formato } from "../web/js/estudio-sesion.js";

const AHORA = Date.UTC(2026, 10, 6, 21, 0, 0); // 18:00 en Santiago
const HORA = 3_600_000;

test("estudio: frases y falsos positivos", () => {
  const casos = [
    ["a estudiar 25 minutos", 25, null, false],
    ["Jarvis, estudiemos 40 minutos de mate", 40, "Matemáticas", false],
    ["pomodoro", 25, null, true],
    ["inicia un pomodoro de historia", 25, "Historia", true],
    ["modo estudio veinte minutos", 20, null, false],
    ["vamos a estudiar química 30 minutos", 30, "Química", false],
  ];
  for (const [f, minutos, materia, pomodoro] of casos) assert.deepEqual(parseEstudio(f), { op: "iniciar", minutos, materia, pomodoro }, f);
  for (const [f, op] of [["¿cuánto me queda?", "queda"], ["terminé de estudiar", "terminar"], ["cancela el estudio", "cancelar"], ["¿cuál es mi racha?", "racha"]]) {
    assert.equal(parseEstudio(f)?.op, op, f);
  }
  for (const f of [
    "a estudiar", "modo estudio", "activa modo estudio", "qué tengo para mañana", "recuérdame cómo se hace una división",
    "me saqué una foto", "pon mi lista de reproducción", "gasté mucho tiempo", "qué es la técnica pomodoro", "salsa pomodoro",
    "cuánto me queda de batería", "cuánto me queda en la mesada", "terminé la tarea", "cancela el recordatorio del estudio",
    "estudiar 20 minutos al día sirve", "a estudiar 900 minutos",
  ]) assert.equal(parseEstudio(f), null, f);
  assert.equal(formato(61_000), "01:01");
  assert.equal(formato(-5), "00:00");
});

async function levantar() {
  const reloj = clock(AHORA);
  const { db } = await memDb();
  const ctx = await buildContext({ db, env: { OWNER_PASSWORD: "prueba-123" }, now: reloj, webpush: null, providers: [],
    fetch: async () => { throw new Error("sin red en pruebas"); } });
  const decir = (text, source) => ctx.chat.handle({ userId: ctx.ownerId, text, source });
  const sesiones = () => all(db, "SELECT * FROM estudio_sesiones ORDER BY id");
  const avisos = () => all(db, "SELECT * FROM reminders ORDER BY id");
  return { ctx, db, reloj, decir, sesiones, avisos };
}

test("estudio: sesión, aviso, cancelar y privacidad", async () => {
  const { db, reloj, decir, sesiones, avisos } = await levantar();
  assert.doesNotMatch((await decir("¿cuánto me queda?")).reply, /minutos/); // sin sesión responde mesada
  const r = await decir("a estudiar 25 minutos");
  assert.deepEqual([r.status, r.private, r.temporizador_min], ["funcion", true, 25]);
  const [a] = await avisos();
  assert.deepEqual([a.text, Number(a.due_at)], ["Descanso, señor: lleva 25 minutos", AHORA + 25 * 60_000]);
  reloj.advance(10 * 60_000);
  assert.match((await decir("¿cuánto me queda?")).reply, /15 minutos/);
  assert.match((await decir("cancela el estudio")).reply, /cancelada/);
  assert.equal((await avisos()).length, 0);
  assert.equal((await sesiones())[0].estado, "cancelada");
  assert.match((await decir("¿cuál es mi racha?")).reply, /no tiene racha/);
  const msgs = await all(db, "SELECT private FROM messages WHERE provider='funcion'");
  assert.ok(msgs.length && msgs.every((m) => Number(m.private) === 1));
});

test("estudio: terminar antes y racha de días seguidos", async () => {
  const { reloj, decir, sesiones, avisos } = await levantar();
  await decir("pomodoro");
  reloj.advance(12 * 60_000);
  assert.match((await decir("terminé de estudiar")).reply, /12 minutos.*1 día/);
  assert.equal((await avisos()).length, 0);
  reloj.advance(24 * HORA);
  assert.match((await decir("mi racha")).reply, /1 día/); // hoy aún no estudia: no se corta
  await decir("estudiemos 40 minutos de mate");
  reloj.advance(41 * 60_000); // se completa sola
  assert.match((await decir("¿cuál es mi racha?")).reply, /2 días/);
  assert.deepEqual((await sesiones()).map((s) => s.estado), ["completa", "completa"]);
  reloj.advance(48 * HORA);
  assert.match((await decir("mi racha")).reply, /no tiene racha/);
});

test("estudio: la escena registra 50 minutos y respeta la sesión en marcha", async () => {
  const { decir, sesiones } = await levantar();
  assert.equal((await decir("a estudiar")).status, "escena");
  assert.equal((await decir("modo estudio")).status, "escena");
  const s = await sesiones();
  assert.deepEqual([s.length, Number(s[0].minutos), s[0].estado], [1, 50, "activa"]);
});

test("estudio: Atajo con temporizador_min, /api/estudio con sesión y migración doble", async () => {
  const { ctx, db } = await levantar();
  await initSchema(db);
  await initSchema(db);
  const server = createApp(ctx).listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api`;
    assert.equal((await fetch(`${base}/estudio`)).status, 401);
    const atajo = await ctx.sessions.create(ctx.ownerId, { kind: "shortcut", name: "a" });
    const web = await ctx.sessions.create(ctx.ownerId, { kind: "web", name: "p" });
    const r = await (await fetch(`${base}/shortcut`, { method: "POST", headers: { Authorization: `Bearer ${atajo.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ text: "pomodoro", voz: true }) })).json();
    assert.equal(r.temporizador_min, 25);
    assert.equal(r.audio_b64, undefined);
    const e = await (await fetch(`${base}/estudio`, { headers: { Authorization: `Bearer ${web.token}` } })).json();
    assert.equal(e.sesion.fin, AHORA + 25 * 60_000);
  } finally { server.close(); }
});
