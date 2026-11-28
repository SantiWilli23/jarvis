import test from "node:test";
import assert from "node:assert/strict";
import { memDb, clock } from "./helpers.js";
import { initSchema } from "../server/db/index.js";
import { all } from "../server/db/client.js";
import { classify } from "../server/router/classify.js";
import { createFunciones } from "../server/funciones/index.js";
import { parseMesada } from "../server/funciones/mesada.js";

const AHORA = Date.UTC(2026, 10, 6, 21, 0, 0); // viernes 6 nov 2026, 18:00 en Santiago
const DIA = 86_400_000;

test("mesada: montos hablados", () => {
  const casos = [
    ["gasté 2.000 en el kiosco", 2000], ["gasté $1.500", 1500], ["Jarvis, gasté 2 mil en pan.", 2000], ["gasté dos mil", 2000],
    ["gasté mil quinientos en micro", 1500], ["gasté dos lucas en micro", 2000], ["gasté una luka", 1000], ["gasté una quina", 5000],
    ["gasté una gamba", 100], ["me dieron 10 mil", 10000], ["me gasté veinticinco mil pesos", 25000], ["gasté treinta y cinco mil", 35000],
    ["gasté 1500 pesos ayer", 1500], ["gasté $ 50 en un dulce", 50],
  ];
  for (const [f, monto] of casos) assert.equal(parseMesada(f)?.monto, monto, f);
  assert.deepEqual(parseMesada("gasté 500 en el café"), { op: "anotar", tipo: "gasto", monto: 500, detalle: "el café", ayer: false });
  assert.equal(parseMesada("me dieron 10 mil").tipo, "ingreso");
  assert.deepEqual(parseMesada("mi mesada es de 10 mil los viernes"), { op: "fijar", monto: 10000, cada: "semana", dia: 5 });
  assert.deepEqual(parseMesada("mi mesada es de 20 lucas el 5 de cada mes"), { op: "fijar", monto: 20000, cada: "mes", dia: 5 });
  assert.deepEqual(parseMesada("me dan 5 mil de mesada a la semana"), { op: "fijar", monto: 5000, cada: "semana", dia: null });
});

test("mesada: sin falsos positivos", () => {
  for (const f of [
    "gasté mucho tiempo", "gasté dos horas en la tarea", "gasté 30 minutos", "gasté toda la batería", "gasté 500 megas", "gasté 2000 en datos",
    "gasté mucha plata", "gasté mil horas", "me dieron 10 tareas", "me dieron un 7", "me dieron mil vueltas", "me dieron 100 puntos en la prueba",
    "cuánto me queda de batería", "cuánto tiempo me queda", "me saqué una foto", "recuérdame cómo se hace una división", "a estudiar",
    "qué tengo para mañana", "pon mi lista de reproducción", "borra el último recordatorio", "borra la última nota", "me llamo Lucas",
  ]) assert.equal(parseMesada(f), null, f);
});

test("mesada: registrar, saldo, semana, borrar y mesada automática", async () => {
  const { db, userId } = await memDb();
  const reloj = clock(AHORA);
  const f = createFunciones({ db, now: reloj, fetch: async () => { throw new Error("sin red"); } });
  const decir = async (text) => { const r = await f.intent({ userId, text }); if (r) assert.equal(r.private, true); return r?.reply; };
  assert.match(await decir("¿cuánto me queda?"), /No tengo movimientos/);
  assert.match(await decir("me dieron 10 mil"), /\$10\.000/);
  assert.match(await decir("gasté 2.000 en el kiosco"), /Le quedan \$8\.000/);
  assert.match(await decir("gasté dos lucas en micro"), /\$6\.000/);
  assert.match(await decir("¿cuánto gasté esta semana?"), /\$4\.000.*2 gastos/);
  assert.match(await decir("borra el último gasto"), /micro.*\$8\.000/);
  assert.match(await decir("me llegó la mesada"), /No sé de cuánto/);

  assert.match(await decir("mi mesada es de 5 mil los viernes"), /se suma sola cada viernes/);
  assert.match(await decir("cuánto me queda"), /\$8\.000/); // el día en que se configura no se suma
  reloj.advance(14 * DIA);
  assert.match(await decir("cuánto me queda"), /\$18\.000/);
  assert.match(await decir("cuánto me queda"), /\$18\.000/);
  assert.match(await decir("me llegó la mesada"), /ya está sumada/);
  assert.match(await decir("cuánto gasté esta semana"), /No tiene gastos/);
  assert.match(await decir("quita la mesada"), /Quité/);
  reloj.advance(14 * DIA);
  assert.match(await decir("cuánto me queda"), /\$18\.000/);

  assert.match(await decir("mi mesada es de 1.000"), /No se suma sola/);
  reloj.advance(30 * DIA);
  assert.match(await decir("cuánto me queda"), /\$18\.000/);
  assert.match(await decir("me llegó la mesada"), /\$19\.000/);
  assert.equal((await f.intent({ userId, text: "gasté 500", chatSolo: true })).reply.includes("modo Chat"), true);
  assert.equal(await f.intent({ userId, text: "gasté mucho tiempo" }), null);
});

test("mesada: privada y migración repetible", async () => {
  for (const t of ["gasté 2000", "gaste harto", "mi mesada", "dos lucas", "una luka"]) assert.equal(classify(t).private, true, t);
  for (const t of ["los gastos del Estado", "el desgaste del suelo", "gastemos energía"]) assert.equal(classify(t).private, false, t);
  const { db } = await memDb();
  await initSchema(db);
  await initSchema(db);
  assert.deepEqual(await all(db, "SELECT * FROM gastos"), []);
});
