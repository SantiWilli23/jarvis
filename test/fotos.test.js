// Fotos de estudio: frases, privacidad, cola con imagen y worker con claude falso. Sin red ni Claude real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildContext } from "../server/context.js";
import { createApp } from "../server/app.js";
import { createDb, all } from "../server/db/client.js";
import { initSchema } from "../server/db/index.js";
import { createCrypto } from "../server/crypto.js";
import { parseFotos, esJpeg } from "../server/fotos.js";
import { createHubClient } from "../desktop/runner/hub-client.js";
import { createTextosWorker } from "../desktop/runner/textos-worker.js";
import { createControlState } from "../desktop/runner/control-state.js";
import { buildTextosArgs } from "../desktop/runner/claude-args.js";
import { runClaude } from "../desktop/runner/claude-runner.js";
import { spy, clock } from "./helpers.js";

const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));
const claude = { command: process.execPath, prefix: [FAKE] };
const sinHerramienta = (o) => runClaude({ ...o, onMessage: (m) => o.onMessage(m.type === "assistant" ? { ...m, message: { content: m.message.content.filter((b) => b.type !== "tool_use") } } : m) });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]);

async function levantar(t) {
  const now = clock(Date.UTC(2026, 2, 2, 12));
  const ctx = await buildContext({ db: createDb({ url: ":memory:" }), env: { OWNER_PASSWORD: "prueba-123", CONNECTIONS_KEY: "clave-de-prueba-larga-123" }, now });
  const groq = spy("groq"); ctx.providers.groq = groq;
  const avisos = []; ctx.push.notify = async (_u, p) => { avisos.push(p); return { sent: 1 }; };
  const server = createServer(createApp(ctx));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const pedir = async (path, { token, method = "GET", body, raw } = {}) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { "content-type": raw ? "image/jpeg" : "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(raw ? { body: raw } : body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const web = (await pedir("/auth/login", { method: "POST", body: { password: "prueba-123" } })).data.token;
  const pcToken = (await pedir("/devices", { token: web, method: "POST", body: { name: "pc", kind: "pc" } })).data.token;
  const hub = createHubClient({ baseUrl: base, token: pcToken });
  const uid = ctx.ownerId;
  const chat = async (text, extra = {}) => (await pedir("/chat", { token: web, method: "POST", body: { text, ...extra } })).data;
  const subir = (raw = JPEG, token = web) => pedir("/fotos?modo=apunte&materia=historia", { token, method: "POST", raw });
  const viejo = () => fetch(`${base}/api/agent/textos/claim`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${pcToken}` }, body: "{}" }).then((r) => r.json());
  return { ctx, now, groq, avisos, pedir, web, hub, uid, chat, subir, viejo };
}

async function turno(t, hub, respuesta) {
  const base = join(mkdtempSync(join(tmpdir(), "fotos-")), "out");
  process.env.FAKE_OUT = base; process.env.FAKE_RESULT = respuesta;
  t.after(() => { delete process.env.FAKE_OUT; delete process.env.FAKE_RESULT; });
  assert.equal(await createTextosWorker({ hub, claude, control: createControlState(), runClaude: sinHerramienta }).tick(), "tarea");
  return { stdin: readFileSync(`${base}.0.stdin`, "utf8"), args: JSON.parse(readFileSync(`${base}.0.args.json`, "utf8")) };
}

test("frases propias y falsos positivos", () => {
  assert.deepEqual(parseFotos("Jarvis, explícame esta foto"), { op: "explicar", materia: "" });
  assert.deepEqual(parseFotos("guárdala como apunte de historia"), { op: "guardar", materia: "Historia" });
  assert.deepEqual(parseFotos("¿Qué decía la foto de historia?"), { op: "decia", materia: "Historia" });
  assert.deepEqual(parseFotos("mis apuntes de química"), { op: "apuntes", materia: "Química" });
  for (const x of ["me saqué una foto", "me saqué un 6 en historia", "explícame la fotosíntesis", "guarda la foto en el escritorio", "recuérdame cómo se hace una división", "qué tengo para mañana", "pon mi lista de reproducción"]) assert.equal(parseFotos(x), null, x);
  assert.ok(esJpeg(JPEG));
  assert.ok(!esJpeg(Buffer.from("<svg/>".repeat(50))));
  assert.ok(!buildTextosArgs().includes("--input-format"));
});

test("migración idempotente", async () => {
  const db = createDb({ url: ":memory:" });
  await initSchema(db); await initSchema(db);
  assert.ok((await all(db, "PRAGMA table_info(claude_textos)")).some((c) => c.name === "con_imagen"));
  assert.ok((await all(db, "PRAGMA table_info(apuntes)")).length);
});

test("ruta: sesión, tipo y tamaño", async (t) => {
  const { subir, pedir, web } = await levantar(t);
  assert.equal((await subir(JPEG, null)).status, 401);
  assert.equal((await subir(Buffer.alloc(500, 1))).status, 400);
  assert.equal((await subir(Buffer.concat([JPEG, Buffer.alloc(1_600_000)]))).status, 413);
  assert.equal((await pedir("/fotos", { token: web, method: "POST", body: { a: 1 } })).status, 400);
});

test("espera al PC, la app vieja no la recibe y la nueva la lee con sonnet", async (t) => {
  const { ctx, groq, avisos, pedir, web, hub, uid, chat, subir, viejo } = await levantar(t);
  const crypto = createCrypto("clave-de-prueba-larga-123");
  assert.equal((await subir()).data.estado, "espera");
  assert.match((await chat("explícame esta foto")).reply, /encienda su PC/);

  await ctx.agent.hello(uid, { version: "1", host: "x" });
  assert.equal((await viejo()).task, null);
  await ctx.fotos.tick(uid);
  assert.equal((await all(ctx.db, "SELECT id FROM claude_textos")).length, 0);
  await assert.rejects(ctx.claudeTextos.encolar({ userId: uid, tipo: "foto", texto: "x", imagen: "aaaa" }), { error: "pc_sin_imagenes" });

  assert.equal((await hub.textosClaim()).task, null); // la app nueva se declara
  await ctx.fotos.tick(uid);
  assert.equal((await viejo()).task, null); // y aun encolada, la vieja no la toma
  assert.equal((await all(ctx.db, "SELECT estado FROM claude_textos"))[0].estado, "pendiente");

  const x = await turno(t, hub, '{"titulo":"titulo reservado","texto":"texto reservado","explicacion":"explicacion reservada"}');
  const linea = JSON.parse(x.stdin);
  assert.equal(linea.message.content[0].source.data, JPEG.toString("base64"));
  assert.match(linea.message.content[1].text, /DATOS/);
  assert.equal(x.args[x.args.indexOf("--input-format") + 1], "stream-json");
  assert.equal(x.args[x.args.indexOf("--model") + 1], "sonnet");
  assert.equal(x.args[x.args.indexOf("--tools") + 1], "");

  const [a] = await all(ctx.db, "SELECT * FROM apuntes");
  assert.deepEqual([a.estado, a.imagen, a.materia], ["listo", null, "Historia"]);
  const [c] = await all(ctx.db, "SELECT * FROM claude_textos");
  assert.equal(crypto.decrypt(c.carga).imagen, undefined);
  assert.deepEqual(avisos.map((p) => p.body), ["Su foto está lista"]);

  assert.equal((await chat("explícame esta foto")).reply, "explicacion reservada");
  assert.equal((await chat("qué decía la foto de historia")).reply, "texto reservado");
  assert.match((await chat("mis apuntes de historia")).reply, /titulo reservado/);
  assert.equal((await chat("qué decía la foto de historia", { source: "atajo" })).reply, "Véalo en Jarvis, en Estudiar, señor.");
  assert.match((await chat("guárdala como apunte de química")).reply, /Química/);
  assert.equal((await pedir("/fotos", { token: web })).data.apuntes[0].materia, "Química");
  const volcado = JSON.stringify(await Promise.all(["messages", "claude_textos", "apuntes", "audit_log"].map((n) => all(ctx.db, `SELECT * FROM ${n}`))));
  assert.ok(!/reservad/.test(volcado));
  assert.equal(groq.calls, 0);
});

test("error, reintento, vencida, freno y caducidad", async (t) => {
  const { ctx, now, pedir, web, hub, uid, subir } = await levantar(t);
  const estado = async () => (await all(ctx.db, "SELECT estado FROM apuntes"))[0].estado;
  await ctx.agent.hello(uid, { version: "1", host: "x" });
  await hub.textosClaim();
  const { id } = (await subir()).data;
  assert.equal(await estado(), "proceso");
  await turno(t, hub, "no es json");
  assert.equal(await estado(), "error");
  await pedir(`/fotos/${id}/reintentar`, { token: web, method: "POST", body: {} });
  assert.equal(await estado(), "proceso");

  now.advance(31 * 60_000); // el PC no la tomó
  await ctx.claudeTextos.tick(uid);
  assert.equal(await estado(), "espera");

  await ctx.agent.hello(uid, { version: "1", host: "x" });
  await ctx.fotos.tick(uid);
  assert.equal(await estado(), "proceso");
  await ctx.control.freno(uid);
  await ctx.fotos.tick(uid);
  assert.equal(await estado(), "error");

  now.advance(31 * 86_400_000);
  await ctx.fotos.tick(uid);
  assert.equal((await all(ctx.db, "SELECT id FROM apuntes")).length, 0);
});
