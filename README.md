# GV Voice Studio

![Voice Studio en el escritorio](apps/voice-studio/tests/screenshots/desktop-dark-1440.png)

Grabá una voz con permiso, editá la toma y generá una frase en español. Podés escuchar la referencia
y comparar el resultado antes de descargar el WAV.

En español podés elegir **Conversación rioplatense** para grabar con voseo y preguntas. En tomas de
más de 30 segundos, **Entonación y pausas** busca un tramo con variaciones de tono. Escuchalo antes
de decidir qué referencia usar.

## Primer inicio

Usá Windows x64, Node.js 24 y npm. Desde esta carpeta ejecutá:

```sh
npm ci
npm run build
npm start
```

Abrí http://127.0.0.1:15176. Para cerrar la interfaz y el motor pulsá Ctrl+C en la terminal. La
aplicación no se registra al iniciar Windows.

## Clonación local opcional

Con el estudio cerrado, Python 3.12 y uv disponibles, ejecutá `npm run prepare:cpu` una vez.
Descarga el servidor oficial Voicebox 0.6.0 y prepara un entorno aislado con paquetes verificados.
Requiere conexión y varios GB de disco. Ejecutá `npm start` y descargá explícitamente Qwen Base 0.6B
o 1.7B desde Clonar. Whisper Base permite transcribir. Revisá las licencias de cada modelo antes de
distribuir audio.

La interfaz, la API y el motor usan exclusivamente la dirección local, en los puertos 15176, 15177
y 27494. Si están ocupados, el inicio se cancela. La carpeta `.runtime` contiene datos privados de
esta copia. No la compartas. No hay servicios de pago ni sincronización de grabaciones.

[Guía de uso](docs/uso.md) · [Voicebox](https://github.com/jamiepine/voicebox/tree/v0.6.0) ·
[Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS)

## Desarrollo

Ejecutá `npm run typecheck`, `npm test` y `npm run build` antes de entregar cambios. El código de la
aplicación está en `apps/voice-studio`. Las actualizaciones se distribuyen por Git. No se ejecutan
tareas de mantenimiento mientras usás el estudio.
