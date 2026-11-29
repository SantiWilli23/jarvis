// Escucha permanente de /m: tocar el orbe la prende o apaga. Se espera "Hey Jarvis" en el propio teléfono;
// solo el audio de la orden va a /api/stt. No se reactiva sola al abrir la app.
import { api, getToken } from "../api.js";
import { createMaquina, wav16, transcribirConPlazo, leerOrden } from "./maquina.js";
import { anotar, registro, alAnotar } from "./diag.js";

// Va en #slabel: en la vista móvil #smodel está oculto.
const TEXTO = {
  cargando: "Preparando la escucha…",
  esperando: "Atento: di «Hey Jarvis»",
  orden: "Escuchando",
  seguimiento: "Siga hablando",
  ocupada: "En espera",
  procesando: "En espera",
  pausada: "Pausado: toca para reanudar",
  apagada: "En espera",
};

export function iniciarEscucha({ say, decir, callar, hablando, transcribe, converse, ocupada, setState, store, subscribe, desbloquearVoz }) {
  const $ = (id) => document.getElementById(id);
  let depurar = new URLSearchParams(location.search).get("debug") === "1";
  try { depurar ||= localStorage.getItem("jarvis_diag") === "1"; } catch { /* modo privado */ }
  let ac = null, stream = null, nodo = null, worker = null, listo = null, candado = null, timer = null;
  let turno = 0, gen = 0, cargando = false, reanudando = false, ultimoBloque = 0, puntaje = 0, maximo = 0, error = "";

  let fuente = null, micGen = 0, pedidoId = 0, nota = "", notaHasta = 0;

  const maquina = createMaquina({ alCambiar, alOrden, alSinVoz: () => noOido(), alCierre });

  /* ---------- pantalla ---------- */
  let panel = null, vivo = null, lista = null;
  function montarPanel() {
    panel?.remove(); panel = vivo = lista = null;
    if (!depurar) return;
    panel = document.body.appendChild(document.createElement("div"));
    panel.style.cssText = "position:fixed;left:6px;top:64px;z-index:60;padding:6px;font:11px monospace;background:#000d;color:#9fe;max-width:90vw";
    vivo = panel.appendChild(document.createElement("pre"));
    lista = panel.appendChild(document.createElement("pre"));
    vivo.style.cssText = "margin:0;white-space:pre-wrap";
    lista.style.cssText = "margin:4px 0;white-space:pre-wrap;max-height:22vh;overflow:auto;-webkit-user-select:text;user-select:text";
    const copiar = panel.appendChild(document.createElement("button"));
    copiar.type = "button"; copiar.textContent = "Copiar";
    copiar.style.cssText = "font:inherit;padding:8px 14px";
    copiar.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(registro()); copiar.textContent = "Copiado"; }
      catch { getSelection()?.selectAllChildren(lista); copiar.textContent = "Seleccionado: copie a mano"; }
    });
    verRegistro();
  }
  function verRegistro() {
    if (!lista) return;
    lista.textContent = registro();
    lista.scrollTop = lista.scrollHeight;
  }
  function depuracion() {
    if (!vivo) return;
    const n = maquina.nivel();
    vivo.textContent = `estado: ${cargando ? "cargando" : maquina.estado()}\npuntaje: ${puntaje.toFixed(2)} (máx ${maximo.toFixed(2)})\nruido: ${Math.round(n.piso)} umbral: ${Math.round(n.umbral)}\naudio: ${ac?.state ?? "-"}\nerror: ${error || "-"}`;
  }
  function pintar() {
    const e = cargando ? "cargando" : maquina.estado();
    if (store.state === "idle" || (store.state === "listening" && e === "orden")) {
      $("slabel").textContent = TEXTO[e];
    }
    if (Date.now() < notaHasta) $("slabel").textContent = nota;
    $("orb").setAttribute("aria-label", e === "apagada" ? "Orbe de Jarvis, toque para prender la escucha" : e === "pausada" ? "Orbe de Jarvis, toque para reanudar" : "Orbe de Jarvis, toque para apagar la escucha");
    depuracion();
  }
  const aviso = (msg) => { error = msg; say("Jarvis", msg); depuracion(); };
  // aviso corto en la etiqueta del orbe, sin pisar la respuesta que está en pantalla
  const avisoCorto = (msg) => { nota = msg; notaHasta = Date.now() + 4000; $("slabel").textContent = msg; };
  const noOido = () => decir("No le oí, señor.");
  function alCierre(motivo, datos) {
    anotar("cierre", { motivo, ...datos });
    if (motivo === "ocupada") avisoCorto("Ocupado: repita el pedido");
  }

  function alCambiar(e) {
    anotar("estado", { a: e, wake: puntaje });
    if (e === "procesando") soltarMic(); // en iOS la voz se calla mientras el micrófono captura
    if (e === "esperando") { gen++; worker?.postMessage({ tipo: "reiniciar" }); }
    if (e === "esperando" || e === "seguimiento") ultimoBloque = Date.now();
    if (e === "orden") { setState("listening"); say("Usted", "…le escucho."); }
    else if (store.state === "listening" && !ocupada()) setState("idle");
    if ((e === "esperando" || e === "seguimiento") && !stream && !cargando) reanudar();
    pintar();
  }

  /* ---------- micrófono ---------- */
  function soltarMic() {
    micGen++;
    if (stream) anotar("mic_soltado", { ac: ac?.state });
    if (nodo) { nodo.port.onmessage = null; nodo.port.postMessage("fin"); nodo.disconnect(); nodo = null; }
    fuente?.disconnect(); fuente = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
  }
  function perdido() {
    if (!maquina.microfonoPerdido()) reanudar();
  }
  async function abrirMic() {
    const mio = turno;
    soltarMic();
    const mic = micGen;
    const viejo = () => mio !== turno || mic !== micGen;
    const s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (viejo()) return void s.getTracks().forEach((t) => t.stop());
    stream = s;
    await Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 1500))]); // iOS puede dejarlo colgado sin un toque
    if (viejo()) return;
    if (ac.state !== "running") throw new Error("audio_suspendido");
    nodo = new AudioWorkletNode(ac, "escucha-16k", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    nodo.port.onmessage = ({ data }) => {
      ultimoBloque = Date.now();
      if (maquina.estado() === "esperando") worker?.postMessage({ tipo: "audio", bloque: data, gen });
      maquina.audio(data);
      depuracion();
    };
    fuente = ac.createMediaStreamSource(stream);
    fuente.connect(nodo);
    nodo.connect(ac.destination); // salida muda: mantiene vivo el worklet en Safari
    for (const pista of stream.getTracks()) {
      pista.onended = () => { anotar("pista", { ev: "ended" }); if (stream === s) perdido(); };
      pista.onmute = () => anotar("pista", { ev: "mute" });
      pista.onunmute = () => anotar("pista", { ev: "unmute" });
    }
    ultimoBloque = Date.now();
    anotar("mic_abierto", { ac: ac.state, hz: ac.sampleRate });
  }

  /* ---------- detector ---------- */
  function cargarDetector() {
    if (listo) return listo;
    listo = (async () => {
      const info = await api("/wake/estado");
      if (!info.ort) throw new Error("Al servidor le falta onnxruntime-web, señor.");
      if (info.faltan.length) throw new Error("Faltan los modelos de «Hey Jarvis» en el servidor, señor: " + info.faltan.join(", "));
      worker = new Worker("/js/wake/worker.js", { type: "module" });
      await new Promise((bien, mal) => {
        worker.onerror = () => mal(new Error("No pude arrancar el detector en este teléfono, señor."));
        worker.onmessage = ({ data }) => {
          if (data.tipo === "listo") bien();
          else if (data.tipo === "error") {
            const msg = "Falló el detector, señor: " + data.msg;
            mal(new Error(msg));
            if (maquina.estado() !== "apagada") { apagar(); worker?.terminate(); worker = null; listo = null; aviso(msg); }
          }
          else if (data.tipo === "puntaje") { puntaje = data.puntaje; maximo = Math.max(maximo, puntaje); depuracion(); }
          else if (data.tipo === "oido" && data.gen === gen) {
            puntaje = data.puntaje ?? puntaje;
            anotar("wake", { wake: puntaje, ocupada: ocupada() });
            if (ocupada()) avisoCorto("Ocupado: espere un momento");
            else maquina.activada();
          }
        };
        worker.postMessage({ tipo: "cargar", info, token: getToken(), depurar });
      });
    })().catch((e) => { worker?.terminate(); worker = null; listo = null; throw e; });
    return listo;
  }

  /* ---------- orden ---------- */
  async function alOrden(muestras) {
    const mio = turno, id = ++pedidoId;
    const vigente = () => mio === turno && id === pedidoId; // ni apagada ni vencida
    let seguir = false;
    setState("thinking");
    const t0 = Date.now();
    try {
      const { text } = await transcribirConPlazo(transcribe, new Blob([wav16(muestras)], { type: "audio/wav" }));
      const { tipo, orden } = leerOrden(text);
      anotar("stt", { ms: Date.now() - t0, http: 200, largo: String(text ?? "").length, soloFrase: tipo === "frase" });
      if (!vigente()) { if (store.state === "thinking") setState("idle"); return; } // la orden se descarta
      setState("idle");
      if (tipo === "frase") { say("Jarvis", "Dígame, señor."); seguir = true; }
      else if (tipo === "nada") noOido();
      else if ((await converse(orden, false)) === false) say("Jarvis", "Estaba ocupado y no tomé su pedido, señor. Repítalo en un momento.");
      else seguir = true;
    } catch (e) {
      anotar("stt_fallo", { ms: Date.now() - t0, http: e?.status || 0, error: e?.name });
      if (store.state === "thinking") setState("idle");
      if (vigente()) say("Jarvis", e?.name === "TimeoutError" ? "La transcripción tardó demasiado, señor. Inténtelo de nuevo." : "Falló la transcripción, señor.");
    }
    if (vigente()) maquina.terminada(seguir);
  }

  /* ---------- prender, pausar, apagar ---------- */
  async function pantalla() {
    try {
      if (candado && !candado.released) return;
      const c = await navigator.wakeLock?.request("screen");
      if (maquina.estado() === "apagada") c?.release(); else candado = c;
    } catch { error = "no pude mantener la pantalla encendida"; }
  }
  function vigilar() {
    if (maquina.ocupado(ocupada(), hablando()) === "vencida") {
      pedidoId++;
      anotar("vencida", {});
      callar();
      aviso("Tardé demasiado y lo dejé, señor. Repita el pedido.");
    }
    // el micrófono puede morir (otra grabación, llamada): se reabre
    if (!reanudando && ["esperando", "orden", "seguimiento"].includes(maquina.estado()) && Date.now() - ultimoBloque > 3000) perdido();
    pintar();
  }
  // Reabre el micrófono: tras contestar, al volver a la app o con un toque en el orbe.
  async function reanudar() {
    if (reanudando || document.hidden) return;
    reanudando = true;
    const mio = turno;
    let reloj;
    try {
      await Promise.race([abrirMic(), new Promise((_, mal) => { reloj = setTimeout(mal, 8000, new Error("micro_colgado")); })]);
      if (mio === turno && !document.hidden) {
        error = "";
        maquina.reanudar();
        maquina.microfonoListo();
        pantalla();
      }
    } catch (e) {
      anotar("mic_fallo", { error: e?.name, ac: ac?.state });
      if (mio === turno) {
        soltarMic();
        maquina.pausar();
        aviso("Toque el orbe para seguir.");
      }
    } finally { clearTimeout(reloj); reanudando = false; pintar(); }
  }
  async function encender() {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode || !window.Worker) return aviso("Este navegador no permite la escucha permanente, señor.");
    const mio = ++turno;
    cargando = true; error = ""; maximo = 0;
    pintar();
    try {
      ac = new AudioContext(); // dentro del toque (iOS)
      ac.resume().catch(() => {});
      await ac.audioWorklet.addModule("/js/wake/worklet.js");
      if (mio !== turno) return;
      await abrirMic();
      if (mio !== turno) return;
      await cargarDetector();
      if (mio !== turno) return;
      cargando = false;
      maquina.encender();
      timer = setInterval(vigilar, 250);
      pantalla();
      if (document.hidden) { maquina.pausar(); soltarMic(); }
    } catch (e) {
      if (mio !== turno) return;
      apagar();
      aviso(e?.name === "NotAllowedError" ? "No tengo permiso para el micrófono, señor. Revise los ajustes de Safari."
        : e?.message === "audio_suspendido" ? "El audio no arrancó, señor. Toque el orbe otra vez." : e?.message || "No pude prender la escucha, señor.");
    }
  }
  function apagar() {
    turno++; cargando = false;
    clearInterval(timer);
    maquina.apagar();
    soltarMic();
    ac?.close().catch(() => {}); ac = null;
    candado?.release().catch(() => {}); candado = null;
    pintar();
  }

  $("orb").addEventListener("click", () => {
    desbloquearVoz();
    store.greeted = true;
    const e = maquina.estado();
    if (cargando) apagar();
    else if (e === "apagada") encender();
    else if (e === "pausada") { ac?.resume().catch(() => {}); reanudar(); }
    else apagar();
  });
  document.addEventListener("visibilitychange", () => {
    if (maquina.estado() === "apagada") return;
    if (document.hidden) { maquina.pausar(); soltarMic(); }
    else reanudar();
  });
  window.addEventListener("pagehide", apagar);
  subscribe((what) => { if (what === "state") pintar(); });
  $("mdiag")?.addEventListener("click", () => {
    depurar = !depurar;
    try { depurar ? localStorage.setItem("jarvis_diag", "1") : localStorage.removeItem("jarvis_diag"); } catch { /* modo privado */ }
    $("mdiag").setAttribute("aria-pressed", String(depurar));
    montarPanel(); depuracion();
  });
  $("mdiag")?.setAttribute("aria-pressed", String(depurar));
  alAnotar(verRegistro);
  montarPanel();
  try { caches.keys().then((ks) => anotar("sw", { cache: ks.filter((k) => k.startsWith("jarvis-shell-")).join("_") || "ninguna" }), () => {}); } catch { /* sin Cache API */ }
  $("hint").textContent = "Toque el orbe para escuchar «Hey Jarvis»; el micrófono graba una sola orden.";
  pintar();
  return { apagar };
}
