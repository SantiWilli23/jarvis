# Voz Piper (en el aparato)

Jarvis sintetiza su voz en el navegador (`web/js/piper-worker.js`). El texto no sale del aparato; el servidor solo sirve archivos, todos con sesión.

- En el PC se descarga sola al entrar. En el iPhone: Más, Configuración, "Voz de Jarvis: Descargar" (unos 95 MB, mejor con Wi-Fi).
- Mientras no esté lista, o si una frase falla o tarda más de 8 s, habla la voz de siempre.
- Ajustes: `config/providers.json` > `voz.piper` (`gravedad` en semitonos, `velocidad`, `length_scale` = 1/velocidad; `cuerpo` 0 = sin filtro de bajos, sin implementar).
- Modelo `es_ES-davefx-medium` (https://huggingface.co/rhasspy/piper-voices): no va en git. Con `PIPER_DIR` se usa esa carpeta; sin ella el servidor lo baja a la carpeta temporal. Siempre se verifica su sha256.

## Licencia del fonemizador (GPL)

El fonemizador es `@diffusionstudio/piper-wasm` 1.0.0, que incluye **espeak-ng, GPL-3.0**. No se copia a este repositorio: se instala con npm y el servidor entrega sus tres archivos solo bajo `/api/voz/motor/*` con sesión. El único cambio es añadir `export default createPiperPhonemize;` al final del `.js` al entregarlo.

Código fuente: https://github.com/diffusionstudio/piper-wasm y https://github.com/espeak-ng/espeak-ng
