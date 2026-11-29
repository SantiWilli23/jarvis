// Archivos de la voz Piper (se sintetiza en el aparato; aquí solo se sirven), siempre con sesión.
// El fonemizador (npm @diffusionstudio/piper-wasm, https://github.com/diffusionstudio/piper-wasm) incluye espeak-ng,
// GPL-3.0 (código fuente: https://github.com/espeak-ng/espeak-ng): no va en este repo. Ver docs/VOZ-PIPER.md.
// El modelo tampoco va en git: sale de PIPER_DIR o se baja una vez, y siempre se verifica su sha256.
import { Router } from "express";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionCookie } from "../auth/middleware.js";

const raiz = fileURLToPath(new URL("../..", import.meta.url));
const ORIGEN = "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/davefx/medium/";
export const MODELOS = {
  "es_ES-davefx-medium.onnx": "d2c9224e122321aac3c33343957fff4d0f465226cb74c66b0f520ca3f8c0dd07",
  "es_ES-davefx-medium.onnx.json": "7d82d069eccca0f87963bd23c33166fe1ef6d24a6b231543931bfe692397f256",
};
const MOTOR = { "piper_phonemize.js": "text/javascript", "piper_phonemize.wasm": "application/wasm", "piper_phonemize.data": "application/octet-stream" };
const PRIVADO = "private, max-age=31536000, immutable"; // la URL lleva la versión

const version = (dir) => { try { return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version; } catch { return null; } };
const parametros = () => { try { return JSON.parse(readFileSync(join(raiz, "config", "providers.json"), "utf8")).voz.piper; } catch { return {}; } };

export function createVoz({
  env = process.env, fetch: f = globalThis.fetch, modelos = MODELOS, tmp = join(tmpdir(), "jarvis-voz"),
  motorDir = join(raiz, "node_modules", "@diffusionstudio", "piper-wasm"), ortDir = join(raiz, "node_modules", "onnxruntime-web"), voz = parametros(),
} = {}) {
  const listos = new Map(), enCurso = new Map();

  async function huella(ruta) {
    const h = createHash("sha256");
    for await (const trozo of createReadStream(ruta)) h.update(trozo);
    return h.digest("hex");
  }

  // Descarga a disco mientras calcula el hash (el modelo pesa ~60 MB: no se junta en memoria).
  async function descargar(nombre) {
    const res = await f(ORIGEN + nombre, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`descarga de ${nombre}: HTTP ${res.status}`);
    await mkdir(tmp, { recursive: true });
    const ruta = join(tmp, nombre), parte = `${ruta}.parte`, h = createHash("sha256");
    try {
      const archivo = await open(parte, "w");
      try { for await (const trozo of res.body) { h.update(trozo); await archivo.write(trozo); } }
      finally { await archivo.close(); }
      if (h.digest("hex") !== modelos[nombre]) throw new Error(`sha256 distinto en ${nombre}`);
      await rename(parte, ruta);
    } finally { await rm(parte, { force: true }); }
    return ruta;
  }

  // Con PIPER_DIR solo se usa esa carpeta; sin ella, la copia temporal o la descarga.
  async function buscar(nombre) {
    const ruta = join(env.PIPER_DIR || tmp, nombre);
    if (existsSync(ruta) && (await huella(ruta)) === modelos[nombre]) return ruta;
    if (env.PIPER_DIR) throw new Error(`${nombre} falta en PIPER_DIR o su sha256 es distinto`);
    return descargar(nombre);
  }

  async function modelo(nombre) {
    if (!Object.hasOwn(modelos, nombre)) return null;
    if (listos.has(nombre) && existsSync(listos.get(nombre))) return listos.get(nombre);
    if (!enCurso.has(nombre)) {
      enCurso.set(nombre, buscar(nombre)
        .then((r) => { listos.set(nombre, r); return r; })
        .catch((e) => { console.error("[voz]", e?.message); return null; })
        .finally(() => enCurso.delete(nombre)));
    }
    return enCurso.get(nombre);
  }

  const enviar = (res, next, ruta, headers) =>
    res.sendFile(ruta, { dotfiles: "allow", cacheControl: false, headers }, (e) => { if (e && !res.headersSent) next(e); });

  function routes() {
    const r = Router();
    // No descarga nada: el modelo se busca cuando el aparato lo pide.
    r.get("/estado", (req, res) => {
      // El import() del motor no puede mandar Authorization, va con la cookie: se renueva aquí por si la sesión ya no la tiene.
      res.append("Set-Cookie", sessionCookie(req, req.sessionToken));
      res.json({ ort: version(ortDir), motor: version(motorDir), modelos, voz });
    });
    r.get("/motor/:archivo", async (req, res, next) => {
      try {
        const { archivo } = req.params;
        const ruta = Object.hasOwn(MOTOR, archivo) ? join(motorDir, "build", archivo) : null;
        if (!ruta || !existsSync(ruta)) return res.status(404).json({ error: "archivo_no_disponible" });
        const headers = { "Content-Type": MOTOR[archivo], "Cache-Control": PRIVADO };
        if (!archivo.endsWith(".js")) return enviar(res, next, ruta, headers);
        // Emscripten clásico: se entrega como módulo para poder importarlo en el worker.
        res.set(headers).send(Buffer.from(`${await readFile(ruta, "utf8")}\nexport default createPiperPhonemize;\n`));
      } catch (e) { next(e); }
    });
    r.get("/modelos/:nombre", async (req, res, next) => {
      try {
        const ruta = await modelo(req.params.nombre);
        if (!ruta) return res.status(404).json({ error: "modelo_no_disponible" });
        enviar(res, next, ruta, { "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store" });
      } catch (e) { next(e); }
    });
    return r;
  }

  return { routes, modelo };
}
