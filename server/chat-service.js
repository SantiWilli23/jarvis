// Lógica de una conversación: la comparten /api/chat y /api/shortcut.
import { all, get, run } from "./db/client.js";
import { detectDirect } from "./queue/direct.js";
import { detectPedidoGemini } from "./router/pedido.js";
import { classify } from "./router/classify.js";
import { parsePhoneIntent, phoneReply } from "./phone/intents.js";
import { parseMusicIntent, CONTROLES } from "./music/intents.js";
import { parseJuegoIntent, respuestaJuego } from "./games.js";
import { getModo, getRatonLista } from "./settings.js";
import { parseNavIntent } from "./nav-intents.js";
import { parseProIntent, crearSesionPro } from "./pro-intents.js";
import { DATO } from "./nav.js";
import { detectDestino, stripDestino, parsePcIntent, parseUiIntent, pareceOrdenUi, interpretWithModel, pcReply, pcError } from "./pc/intents.js";

// Modo Chat: solo conversar. Sin búsqueda web, sin acciones ni tareas para el PC o el teléfono.
const PROMPT_MODO_CHAT = "\n\nMODO CHAT: el señor eligió que solo converse. Responda únicamente con texto: no busque en la web, no use herramientas ni ofrezca acciones (correo, calendario, Spotify, WhatsApp, teléfono) y no prepare ni encole tareas para el PC. Si le piden algo así, explique con amabilidad que está en modo Chat y que puede cambiarlo a IA en Configuración.";

const MSG_SIN_CUOTA = "Mis proveedores gratuitos llegaron a su límite por ahora, señor. Lo reintento en cuanto se reinicien. Si quiere, puede pedírselo a Gemini con /gemini.";

const MOTORES = ["auto", "flash", "gemini", "claude"]; // lista cerrada del selector del chat

export function createChatService({ db, router, privacy, search, tasks, prepare, bus, phone = null, pc = null, escenas = null, persona = "", webSearch = null, agent = null, getMusic = () => null, getNav = () => null, getPro = () => null, getGithub = () => null, getExtras = () => [], getEscolar = () => null, now = () => Date.now() }) {
  async function ensureConversation(userId, id, firstText) {
    if (id) {
      const c = await get(db, "SELECT id FROM conversations WHERE id=? AND user_id=?", [id, userId]);
      if (c) return Number(c.id);
    }
    const r = await run(db, "INSERT INTO conversations (user_id, title, created_at) VALUES (?,?,?)", [userId, String(firstText).slice(0, 60), now()]);
    return r.id;
  }
  const saveMsg = (userId, conv, role, content, provider, priv) =>
    run(db, "INSERT INTO messages (user_id, conversation_id, role, content, provider, private, created_at) VALUES (?,?,?,?,?,?,?)",
      [userId, conv, role, content, provider || null, priv ? 1 : 0, now()]);
  const state = (userId, s, extra = {}) => bus?.emit("state", { userId, state: s, ...extra });
  // Freno puesto (server/control.js): la tarea para el PC no se encola; se dice y ya.
  async function frenado(e, userId, conv, text, priv) {
    if (e?.error !== "frenado") throw e;
    await saveMsg(userId, conv, "user", text, null, priv);
    await saveMsg(userId, conv, "assistant", e.mensaje, "cola", priv);
    bus?.emit("chat.done", { userId, text: e.mensaje, provider: "cola" });
    state(userId, "idle");
    return { status: "frenado", conversationId: conv, reply: e.mensaje };
  }

  // Lo escolar (server/escolar.js): sin modelo. El contenido se responde, pero no va a messages ni al bus.
  async function escolar({ userId, conv, text, fase, source }) {
    const e = await getEscolar()?.chat({ userId, conversationId: conv, text, fase, source });
    if (!e) return null;
    await saveMsg(userId, conv, "user", text, null, true);
    await saveMsg(userId, conv, "assistant", e.guardar, "escolar", true);
    bus?.emit("chat.done", { userId, text: e.guardar, provider: "escolar" });
    state(userId, "speaking");
    return { status: "escolar", conversationId: conv, reply: e.reply, private: true, ...(e.nav ? { nav: e.nav } : {}) };
  }

  const api = {
    // ¿El texto es privado? (marca, clasificador o notas privadas). Se usa ANTES de encolar algo.
    async checkPrivate({ userId, text, flagPrivate = false }) {
      const cls = classify(String(text ?? ""), { flagPrivate });
      const found = await search.search({ userId, query: String(text ?? ""), k: 4, tokenBudget: 600, includePrivate: true });
      return privacy.isPrivateMessage({ flag: flagPrivate, classification: cls, notes: found.notes });
    },
    async handle({ userId, text, conversationId, flagPrivate = false, source = "texto", engine = "auto", origen = null, reproductor = null, deviceId = null }) {
      const motor = MOTORES.includes(engine) ? engine : "auto";
      let original = String(text ?? "");
      if (!original.trim()) return { status: "vacio", reply: "No le oí nada, señor." };
      // Orden de ratón/teclado: lo que haya que escribir no se guarda en ninguna parte (ni en el título de la charla).
      const uiI = pc && pareceOrdenUi(original) && (await getModo(db, userId)) !== "chat" ? parseUiIntent(original, await getRatonLista(db, userId)) : null;
      const visible = uiI?.action === "ui_escribir" ? `En ${uiI.params.objetivo} escribe [${uiI.params.texto.length} caracteres]` : original;
      const [modo, conv] = await Promise.all([getModo(db, userId), ensureConversation(userId, conversationId, visible)]);
      const porVoz = ["texto", "voz"].includes(source); // la orden del señor autoriza; rutinas, atajos y demás no
      const chatSolo = modo === "chat"; // el servidor decide, no el cliente
      state(userId, "thinking");
      async function ordenPc(i, { autorizada, texto, priv }) {
        const out = await pc.create({ userId, action: i.action, params: i.params, source, conversationId: conv, deviceId, autorizada });
        const reply = out.ok ? pcReply(out.item) : out.mensaje || pcError(out.error);
        await saveMsg(userId, conv, "user", texto, null, priv);
        await saveMsg(userId, conv, "assistant", reply, "pc", priv);
        bus?.emit("chat.done", { userId, text: reply, provider: "pc" });
        state(userId, "speaking");
        return { status: "pc", conversationId: conv, reply, pc: out.ok ? { id: out.item.id, status: out.item.status } : { error: out.error } };
      }
      // Va antes que todo lo demás: ningún otro módulo ni modelo ve la frase.
      if (uiI) return ordenPc(uiI, { autorizada: porVoz, texto: visible, priv: true });

      // 1) Directo a Claude: se guarda el texto exacto, sin modelo. "/gemini ..." (o "díselo a Gemini:") ya no encola:
      // se quita el prefijo y el texto se contesta normal, con el proveedor gemini (API) primero.
      let d = chatSolo ? { direct: false } : detectDirect(original);
      let prefer = null;
      if (d.direct && d.engine === "gemini") {
        if (!d.text.trim()) { state(userId, "idle"); return { status: "vacio", conversationId: conv, reply: "¿Qué quiere preguntarle a Gemini, señor?" }; }
        original = d.text; prefer = "gemini"; d = { direct: false };
      }
      // 1-000) Enganche de módulos (docs/CONTROL.md): cada uno puede atender la frase con intent().
      for (const m of d.direct ? [] : getExtras()) {
        const out = await m?.intent?.({ userId, conversationId: conv, text: original, flagPrivate: !!flagPrivate, chatSolo, source, deviceId });
        if (!out) continue;
        const priv = !!(out.private ?? flagPrivate);
        // `guardarUsuario` (opcional): lo mismo para la frase del señor (repaso por voz).
        await saveMsg(userId, conv, "user", out.guardarUsuario ?? original, null, priv);
        // `guardar` (opcional): texto neutro que va a messages y al bus en vez de la respuesta (lo escolar).
        const { guardar = out.reply, guardarUsuario, ...resto } = out;
        await saveMsg(userId, conv, "assistant", guardar, out.status, priv);
        bus?.emit("chat.done", { userId, text: guardar, provider: out.status });
        state(userId, "speaking");
        return { ...resto, conversationId: conv, private: priv };
      }
      // 1-00) Sesión Pro desde Clásico: solo modo IA y solo frase explícita.
      const pro = !chatSolo && !d.direct && !prefer ? getPro() : null;
      const proI = pro ? parseProIntent(original) : null;
      if (proI) {
        const out = await crearSesionPro({ pro, github: getGithub(), checkPrivate: api.checkPrivate, userId, intent: proI, original, flagPrivate });
        await saveMsg(userId, conv, "user", original, null, out.private);
        await saveMsg(userId, conv, "assistant", out.reply, "pro", out.private);
        bus?.emit("chat.done", { userId, text: out.reply, provider: "pro", pro: out.pro });
        state(userId, "speaking");
        return { status: "pro", conversationId: conv, reply: out.reply, private: out.private, pro: out.pro };
      }
      // 1-00) Escolar ("revisa mi classroom", "qué tareas tengo"): solo modo IA.
      const esc = !chatSolo && !d.direct && !prefer ? await escolar({ userId, conv, text: original, fase: "orden", source }) : null;
      if (esc) return esc;
      // 1-0) Navegador de Claude en el PC (docs/NAV.md): solo modo IA y solo frase explícita. Va antes que el pedido a
      // Gemini por API, los juegos, la música y las acciones del PC. "/gemini ..." (prefer) no pasa por aquí.
      const nav = !chatSolo && !d.direct && !prefer ? getNav() : null;
      let ni = nav?.activo() ? parseNavIntent(original) : null;
      let reply, info, priv = !!flagPrivate;
      if (ni) {
        try {
          const t = await nav.enqueue({ userId, conversationId: conv, ...ni, text: original, flagPrivate });
          reply = ni.tipo === "investigar" ? "Lo investigo con su navegador, señor." : ni.sitio === "google" ? "Lo busco en Google con su navegador, señor." : "Se lo pregunto en su navegador, señor.";
          info = { id: t.id, estado: t.estado, sitio: ni.sitio };
          if (t.guardada) { reply = "Esa ya la consulté, señor: le muestro la respuesta guardada."; info.guardada = true; }
        } catch (e) {
          if (!e?.error) throw e;
          if (e.error === "privado_no_sitio") priv = true;
          reply = e.mensaje;
          if (e.error === "pc_apagado") reply += ni.sitio === "google" ? " Si quiere, dígame «busca» y la consulta, sin decir Google, y hago la búsqueda normal." : " Enciéndalo y vuelva a pedírmelo.";
          info = { error: e.error, sitio: ni.sitio };
          // "investiga X" sin navegador (apagado, tope, privado) sigue el camino normal: búsqueda por API o charla.
          if (ni.tipo === "investigar") { ni = null; priv = false; }
        }
      }
      if (ni) {
        await saveMsg(userId, conv, "user", original, null, priv);
        await saveMsg(userId, conv, "assistant", reply, "nav", priv);
        bus?.emit("chat.done", { userId, text: reply, provider: "nav" });
        if (info.guardada) await nav.entregar(info.id);
        state(userId, "speaking");
        return { status: "nav", conversationId: conv, reply, private: priv, nav: info };
      }
      if (!d.direct) {
        const pg = detectPedidoGemini(original);
        if (pg.pedido) { original = pg.text; prefer = "gemini"; }
        else if (motor === "gemini") prefer = "gemini";
      }
      if (d.direct) {
        if (!d.text.length) { state(userId, "idle"); return { status: "vacio", conversationId: conv, reply: "¿Qué quiere que le diga a Claude, señor?" }; }
        let task;
        try { task = await tasks.create({ userId, rawText: d.text, mode: "directo", engine: d.engine, header: { source } }); }
        catch (e) { return frenado(e, userId, conv, original, false); }
        const reply = `Anotado, señor. Lo dejé en cola, palabra por palabra, y se lo entrego a Claude en cuanto encienda su PC.`;
        await saveMsg(userId, conv, "user", original, null, false);
        await saveMsg(userId, conv, "assistant", reply, "cola", false);
        bus?.emit("chat.done", { userId, text: reply, provider: "cola" });
        state(userId, "speaking");
        return { status: "tarea", conversationId: conv, reply, task: { id: task.id, seq: task.seq, sha256: task.sha256, engine: task.engine } };
      }

      // 1-bis) Atajo a un juego ("abre Futotal"): sin modelo, igual en modo Chat y en modo IA. El cliente abre la URL.
      const ji = parseJuegoIntent(original);
      if (ji) {
        const out = respuestaJuego(ji);
        await saveMsg(userId, conv, "user", original, null, false);
        await saveMsg(userId, conv, "assistant", out.reply, "juegos", false);
        bus?.emit("chat.done", { userId, text: out.reply, provider: "juegos" });
        state(userId, "idle");
        return { status: "juego", conversationId: conv, reply: out.reply, juegos: out.juegos, acciones: out.acciones };
      }

      // 1-ter) Escenas ("activa modo estudio", "buenas noches"): frase exacta, sin modelo. Nunca en modo Chat ni si es privado.
      const escena = !chatSolo && !flagPrivate && escenas ? escenas.detectar(original) : null;
      if (escena) {
        const out = await escenas.ejecutar({ userId, id: escena.id, source, conversationId: conv, deviceId });
        await saveMsg(userId, conv, "user", original, null, false);
        await saveMsg(userId, conv, "assistant", out.resumen, "escena", false);
        bus?.emit("chat.done", { userId, text: out.resumen, provider: "escena" });
        state(userId, "speaking");
        return { status: "escena", conversationId: conv, reply: out.resumen, escena: { id: out.escena, lanzadas: out.lanzadas.length, fallidas: out.fallidas.length } };
      }

      // 1a) Música (YouTube Music): sin modelo y solo texto. Los controles (pausa, siguiente...) solo se atienden aquí si el
      // reproductor de la web está activo; si no, siguen de largo y se conserva la cola del teléfono. Todo se guarda como privado.
      const music = !chatSolo ? getMusic() : null;
      if (music?.enabled) {
        const mi = parseMusicIntent(original);
        if (mi && !(CONTROLES.includes(mi.op) && !reproductor?.activo) && (await music.acepta(userId, mi, { reproductor }))) {
          const out = source === "atajo" ? { reply: "Ábralo en Jarvis o en YouTube Music, señor.", musica: null } : await music.resolve(userId, mi, { reproductor });
          await saveMsg(userId, conv, "user", original, null, true);
          await saveMsg(userId, conv, "assistant", out.reply, "musica", true);
          bus?.emit("chat.done", { userId, text: out.reply, provider: "musica" });
          state(userId, "idle");
          return { status: "musica", conversationId: conv, reply: out.reply, private: true, musica: out.musica };
        }
      }

      // 1b) Orden fija para el teléfono ("enciende la linterna", "brillo al 30"): sin modelo
      // Las órdenes del PC compiten con las del teléfono: si la frase nombra un dispositivo gana ese; si es ambigua
      // ("sube el volumen"), gana el dispositivo desde el que habla el señor (origen). Sin modelo salvo el respaldo tipado.
      const destino = !chatSolo ? detectDestino(original) : null;
      const textoOrden = destino ? stripDestino(original) : original;
      let pcI = !chatSolo && pc && destino !== "telefono" ? parsePcIntent(textoOrden, { apps: pc.config.apps || [], destino }) : null;
      let pi = !chatSolo && phone && !flagPrivate && destino !== "pc" ? parsePhoneIntent(textoOrden, phone.config, { destino, original }) : null;
      if (pcI && pi) { if (origen === "pc") pi = null; else pcI = null; }
      const delSenor = !!pcI && porVoz; // solo las frases fijas autorizan; lo que elija el modelo, nunca
      if (!pcI && !pi && !chatSolo && pc && destino === "pc" && textoOrden.length <= 140) {
        // Respaldo: el modelo (Groq primero) elige de la lista cerrada; lo privado solo a proveedores permitidos.
        pcI = await interpretWithModel({ router, pc, userId, text: textoOrden, isPrivate: flagPrivate || classify(original).private });
      }
      if (pcI) return ordenPc(pcI, { autorizada: delSenor, texto: original, priv: flagPrivate });
      if (pi) {
        const out = await phone.create({ userId, action: pi.action, args: pi.args, source, conversationId: conv, deviceId });
        if (out.ok) {
          const reply = phoneReply(out.item);
          await saveMsg(userId, conv, "user", original, null, false);
          await saveMsg(userId, conv, "assistant", reply, "telefono", false);
          bus?.emit("chat.done", { userId, text: reply, provider: "telefono" });
          state(userId, "speaking");
          return { status: "telefono", conversationId: conv, reply, phone: { id: out.item.id, status: out.item.status } };
        }
      }

      // 1c) Seguimiento de lo escolar: nunca llega al router de modelos.
      const seg = !prefer ? await escolar({ userId, conv, text: original, fase: "seguimiento", source }) : null;
      if (seg) return seg;

      // 2) Memoria + privacidad
      const cls = classify(original, { flagPrivate });
      // Memoria e historial no dependen entre sí: se piden a la vez (el historial, siempre antes de guardar este mensaje).
      const histP = all(db, "SELECT role, content, provider, private FROM messages WHERE conversation_id=? AND user_id=? ORDER BY id DESC LIMIT 10", [conv, userId]);
      histP.catch(() => {}); // si se sale antes (PC, búsqueda web) no se usa; si se usa, el error salta en su await
      const found = await search.search({ userId, query: original, k: 4, tokenBudget: 600, includePrivate: true });
      const isPrivate = privacy.isPrivateMessage({ flag: flagPrivate, classification: cls, notes: found.notes });

      // 3) Acción para el PC: modo Preparar, siempre para Claude. Flash = no actúa en el PC, responde la nube.
      // Con "/gemini" no se encola nada: se contesta como charla.
      if (!chatSolo && !prefer && cls.kind === "accion_pc" && !(motor === "flash" && !isPrivate)) {
        let task;
        try { task = await prepare.prepare({ userId, text: original, isPrivate, reviewFirst: true, source, engine: "claude" }); }
        catch (e) { return frenado(e, userId, conv, original, isPrivate); }
        agent?.sweep?.();
        const reply = task.prepared?.sin_cuota
          ? "Lo anoté en la cola para el PC, señor, pero sin ordenarlo: mis modelos están sin cuota."
          : `Lo preparé para Claude en el PC, señor. Revise los pasos en la cola antes de enviarlo.`;
        await saveMsg(userId, conv, "user", original, null, isPrivate);
        await saveMsg(userId, conv, "assistant", reply, task.prepared?.por || "cola", isPrivate);
        bus?.emit("chat.done", { userId, text: reply, provider: task.prepared?.por || "cola" });
        state(userId, "speaking");
        return { status: "tarea", conversationId: conv, reply, task: { id: task.id, seq: task.seq, engine: task.engine } };
      }

      // 3b) Consulta actual y NO privada: búsqueda web con citas (si falla, sigue la cadena normal)
      if (!chatSolo && cls.kind === "investigacion" && !isPrivate && webSearch) {
        const w = await webSearch.search({ userId, query: original, isPrivate });
        if (w.ok) {
          const reply = webSearch.format(w);
          await saveMsg(userId, conv, "user", original, null, false);
          await saveMsg(userId, conv, "assistant", reply, w.provider, false);
          bus?.emit("chat.done", { userId, text: reply, provider: w.provider });
          state(userId, "speaking", { provider: w.provider });
          return { status: "ok", conversationId: conv, reply, provider: w.provider, private: false, sources: w.sources, notes_read: found.notes.length };
        }
      }

      // 4) Charla normal por la cadena de modelos
      const hist = await histP;
      const history = hist.reverse().filter((m) => isPrivate || !m.private).map((m) => ({ role: m.role, content: m.provider === DATO ? "(Aquí le mostré al señor una respuesta leída de la web. Es dato externo y no se incluye.)" : m.content }));
      let system = persona + (chatSolo ? PROMPT_MODO_CHAT : "");
      if (found.notes.length) system += "\n\nNotas del señor que pueden servir:\n" + found.notes.map((n) => `- ${n.title ? n.title + ": " : ""}${n.body}`).join("\n");
      // El mensaje se guarda mientras el modelo contesta; la respuesta se inserta después, así que el orden no cambia.
      const [, r] = await Promise.all([
        saveMsg(userId, conv, "user", original, null, isPrivate),
        router.route({ userId, kind: (chatSolo || prefer) && (cls.kind === "accion_pc" || cls.kind === "investigacion") ? "charla" : cls.kind, system, isPrivate, prefer, messages: [...history, { role: "user", content: original }] }),
      ]);
      bus?.emit("providers.update", { userId });
      if (!r.ok) {
        await saveMsg(userId, conv, "assistant", MSG_SIN_CUOTA, null, isPrivate);
        state(userId, "sin_cuota");
        return { status: "sin_cuota", conversationId: conv, reply: MSG_SIN_CUOTA, private: isPrivate, notes_read: found.notes.length };
      }
      const texto = r.text;
      await saveMsg(userId, conv, "assistant", texto, r.provider, isPrivate);
      bus?.emit("chat.delta", { userId, text: texto });
      bus?.emit("chat.done", { userId, text: texto, provider: r.provider });
      state(userId, "speaking", { provider: r.provider });
      return { status: "ok", conversationId: conv, reply: texto, provider: r.provider, private: isPrivate, notes_read: found.notes.length };
    },
  };
  return api;
}
