// Estados y tiempos de la escucha permanente de /m. Puro: sin DOM ni audio, con reloj inyectable.
// Bloques de entrada: 16 kHz mono en escala int16 (1280 muestras = 80 ms).
export const TIEMPOS = { sinVoz: 6000, silencio: 1500, seguimiento: 8000, maximo: 15000, gracia: 250, eco: 300, previo: 4800, ventana: 3000, procesando: 60000, hablando: 180000 };
const COLA = 6; // bloques (~480 ms) que se conservan tras la última voz al recortar el silencio final
const BAJO_PICO = 0.2; // unos 14 dB bajo el pico de voz

const rms = (b) => { let s = 0; for (const x of b) s += x * x; return Math.sqrt(s / (b.length || 1)); };
const unir = (partes) => {
  const out = new Float32Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { out.set(p, i); i += p.length; }
  return out;
};

// estados: apagada | esperando | orden | procesando | seguimiento | ocupada | pausada
export function createMaquina({ now = Date.now, alOrden, alCambiar = () => {}, alSinVoz = () => {}, alCierre = () => {}, tiempos = TIEMPOS }) {
  let estado = "apagada", niveles = [], pico = 0, previo = [], orden = [], inicio = 0, desde = 0, ultimaVoz = 0, hablo = false, seguidos = 0, fin = null, hastaVoz = 0;
  const bloquesVentana = Math.ceil(tiempos.ventana / 80);
  // piso de ruido: percentil 20 de los últimos 3 s de audio esperando o en seguimiento (no se mide durante la orden)
  const piso = () => {
    if (!niveles.length) return 100;
    const o = [...niveles].sort((a, b) => a - b);
    return o[Math.floor((o.length - 1) * 0.2)];
  };
  // empezar: max(250, 3×piso), con tope en la mitad del pico si este sobresale del ruido (más del doble)
  const empezar = () => { const p = piso(); return Math.max(250, pico > p * 2 ? Math.min(p * 3, pico / 2) : p * 3); };
  const seguirVoz = () => Math.max(piso() * 2, pico * BAJO_PICO);
  const medidas = () => ({ piso: piso(), umbral: estado === "orden" && hablo ? seguirVoz() : empezar(), pico });

  function pasar(e) {
    estado = e; inicio = desde = now(); seguidos = 0; fin = null;
    if (e !== "orden") orden = [];
    if (e !== "orden" && e !== "seguimiento") previo = [];
    alCambiar(e);
  }
  function guardarPrevio(b) {
    previo.push(b);
    let n = previo.reduce((s, p) => s + p.length, 0);
    while (previo.length && n - previo[0].length >= tiempos.previo) n -= previo.shift().length;
  }
  function empezarOrden(yaHablo) {
    orden = [...previo];
    hastaVoz = orden.length;
    pico = yaHablo ? Math.max(0, ...previo.slice(-2).map(rms)) : 0;
    previo = [];
    hablo = yaHablo;
    pasar("orden");
    ultimaVoz = inicio;
  }
  const largo = () => orden.reduce((n, p) => n + p.length, 0);
  const informar = (motivo, muestras) => alCierre(motivo, { seg: muestras / 16000, ...medidas() });
  function cerrar(motivo) {
    if (!hablo) {
      informar("sin_voz", largo());
      pasar("procesando"); // el micrófono queda libre mientras se avisa
      fin = false;
      return alSinVoz();
    }
    const audio = unir(motivo === "silencio" ? orden.slice(0, hastaVoz + COLA) : orden); // menos silencio que subir
    informar(motivo, audio.length);
    pasar("procesando");
    alOrden(audio);
  }

  function audio(bloque) {
    if (!["esperando", "orden", "seguimiento"].includes(estado)) return;
    const b = Float32Array.from(bloque), nivel = rms(b), t = now();
    if (estado !== "orden" && nivel >= 1) { niveles.push(nivel); if (niveles.length > bloquesVentana) niveles.shift(); }

    if (estado === "esperando") return guardarPrevio(b);
    if (estado === "seguimiento") {
      guardarPrevio(b);
      seguidos = t - inicio >= tiempos.eco && nivel > empezar() ? seguidos + 1 : 0;
      if (seguidos >= 2) empezarOrden(true);
      else if (t - inicio >= tiempos.seguimiento) pasar("esperando");
      return;
    }
    orden.push(b);
    if (t - inicio >= tiempos.gracia) { // la cola de "Hey Jarvis" no cuenta
      pico = nivel > pico ? pico + (nivel - pico) * 0.5 : pico * 0.997;
      if (nivel > (hablo ? seguirVoz() : empezar())) { hablo = true; ultimaVoz = t; hastaVoz = orden.length; }
    }
    if (t - inicio >= tiempos.maximo) cerrar("maximo");
    else if (!hablo && t - inicio >= tiempos.sinVoz) cerrar("sin_voz");
    else if (hablo && t - ultimaVoz >= tiempos.silencio) cerrar("silencio");
  }

  return {
    audio,
    estado: () => estado,
    nivel: medidas,
    encender() { if (estado === "apagada") { niveles = []; pico = 0; pasar("esperando"); } },
    apagar() { if (estado !== "apagada") pasar("apagada"); },
    pausar() { if (estado !== "apagada" && estado !== "pausada") pasar("pausada"); },
    reanudar() { if (estado === "pausada") pasar("esperando"); },
    activada() { if (estado === "esperando") empezarOrden(false); },
    // el micrófono volvió a abrirse: los plazos cuentan desde ahora
    microfonoListo() { if (estado === "esperando" || estado === "seguimiento") { inicio = now(); seguidos = 0; } },
    // el micrófono murió: con voz grabada se envía lo que haya (true); si no, se pausa (false)
    microfonoPerdido() {
      if (estado === "orden" && hablo) { cerrar("mic_perdido"); return true; }
      this.pausar();
      return false;
    },
    // la orden ya se contestó (seguir=true: 8 s para continuar); se aplica cuando la app quede libre
    terminada(seguir) { if (estado === "procesando") fin = !!seguir; },
    // devuelve "vencida" si "procesando" se alargó demasiado (60 s sin hablar; 180 s en total aunque hable)
    ocupado(si, hablando = false) {
      if (estado === "procesando") {
        if (!si && fin !== null) return void pasar(fin ? "seguimiento" : "esperando");
        const t = now();
        if (t - inicio >= tiempos.hablando || (!hablando && t - desde >= tiempos.procesando)) { pasar("esperando"); return "vencida"; }
        if (hablando) desde = t;
        return;
      }
      if (si && ["esperando", "orden", "seguimiento"].includes(estado)) {
        if (estado === "orden") informar("ocupada", largo());
        pasar("ocupada");
      } else if (!si && estado === "ocupada") pasar("esperando");
    },
  };
}

// Transcribe con plazo: a los 20 s se aborta y falla con name "TimeoutError".
export function transcribirConPlazo(transcribe, blob, { ms = 20000, poner = setTimeout, quitar = clearTimeout } = {}) {
  const ctl = new AbortController();
  let reloj;
  const plazo = new Promise((_, mal) => {
    reloj = poner(() => { mal(Object.assign(new Error("plazo"), { name: "TimeoutError" })); ctl.abort(); }, ms);
  });
  return Promise.race([plazo, transcribe(blob, { signal: ctl.signal })]).finally(() => quitar(reloj));
}

// Qué se oyó: "nada", solo la "frase" de activación, o una "orden".
export function leerOrden(texto) {
  const orden = quitarFrase(texto);
  return { tipo: orden ? "orden" : String(texto ?? "").trim() ? "frase" : "nada", orden };
}

// WAV PCM 16 bits mono.
export function wav16(muestras, hz = 16000) {
  const v = new DataView(new ArrayBuffer(44 + muestras.length * 2));
  const txt = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  txt(0, "RIFF"); v.setUint32(4, 36 + muestras.length * 2, true); txt(8, "WAVE"); txt(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, hz, true); v.setUint32(28, hz * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  txt(36, "data"); v.setUint32(40, muestras.length * 2, true);
  for (let i = 0; i < muestras.length; i++) v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(muestras[i]))), true);
  return v.buffer;
}

// Quita la frase de activación (o su cola) del principio de lo transcrito.
export const quitarFrase = (texto) => String(texto ?? "")
  .replace(/^[\s¡¿"'.,-]*(?:(?:hey|hei|ey|oye|ei|he|jey|hay)[\s,.!-]*)?(?:jarvis|yarvis|yarbis|jarbis|harvis|charvis)(?![\p{L}\p{N}])[\s,.;:!-]*/iu, "")
  .trim();
