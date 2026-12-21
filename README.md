# GV Voice Studio

![GentleVanguard · GV Voice Studio · Grabá tu voz y probá nuevas frases](cover.png)

¿Querés escuchar cómo quedaría la introducción de un video antes de grabarlo entero? Con GV Voice
Studio podés grabar una muestra, escribir una frase y escucharla con una voz generada a partir de
esa toma. Compará distintas entonaciones y descargá el resultado en WAV.

[**Descargar el código**](https://github.com/EmmanuelOrtiz87/GV-Voice-Studio/archive/refs/heads/main.zip)
· [Instalación](#instalación) · [Primeros pasos](#primeros-pasos) ·
[Recorrido visual](#recorrido-visual) · [Guía de uso](docs/uso.md) · [Ayuda](#ayuda)

**Windows x64** · Grabación en el navegador · Clonación local opcional con Qwen

## Instalación

Descargá el ZIP con una cuenta que tenga acceso al repositorio y descomprimilo. Esta edición se
ejecuta desde el código. Necesitás [Node.js 24](https://nodejs.org/) con npm. Para grabar, conectá
un micrófono y permití que el navegador lo use cuando te lo pida.

Abrí una terminal en la carpeta que contiene `package.json` y ejecutá estos comandos la primera vez.

```sh
npm ci
npm run build
npm start
```

Abrí [GV Voice Studio](http://127.0.0.1:15176/) en el navegador. Ya podés grabar, escuchar y
descargar una toma. Para cerrar el estudio, pulsá **Ctrl+C** en la terminal. La próxima vez alcanza
con ejecutar `npm start`.

### Preparar la clonación local

Si querés generar frases nuevas, instalá [Python 3.12](https://www.python.org/downloads/windows/) y
[uv](https://docs.astral.sh/uv/getting-started/installation/). Cerrá el estudio, guardá una copia
privada de `.runtime` si ya tenés perfiles y ejecutá estos comandos en la misma carpeta.

```sh
npm run prepare:cpu
npm start
```

La preparación descarga el motor de voz local y crea un entorno aislado. Reservá varios GB de disco
y mantené la conexión durante las descargas. En **Clonar**, elegí **Qwen** en el motor local y
descargá **0.6B** para la primera prueba. Podés probar **1.7B** después con la misma frase. Para
transcribir automáticamente también necesitás Whisper Base. Si preferís, escribí la transcripción a
mano.

## Primeros pasos

1. En **Muestras**, elegí **Texto para grabar → Conversación rioplatense** o **Relato**. Pulsá
   **Grabar mi voz** y hablá a tu ritmo durante 45 a 60 segundos.
2. **Usar esta grabación** adjunta el audio al formulario. En **Tipo de referencia**, dejá **WAV ·
   Qwen o XTTS**, revisá el nombre y pulsá **Crear** para guardarlo. Registrá la autorización y
   elegí **Probar con Qwen** para empezar con 0.6B. Podés cambiar de modelo en **Clonar** sin volver
   a grabar.
3. Escuchá el fragmento que servirá de referencia. Revisá la transcripción palabra por palabra y
   guardala.
4. Escribí una frase breve, por ejemplo «¿Cómo andás? Si querés, mañana lo vemos con más calma».
   Generá el audio, escuchalo y descargá el WAV desde el historial.

### Cómo elegir una referencia

En grabaciones de más de 30 segundos podés cambiar el fragmento sin recortar el original.

| Opción                  | Cuándo elegirla                                                 |
| ----------------------- | --------------------------------------------------------------- |
| **Inicio de la toma**   | Empezaste hablando con claridad y querés conservar ese tono.    |
| **Habla continua**      | Hay pausas largas o ruido al principio de la grabación.         |
| **Entonación y pausas** | Querés probar los cambios de tono de una charla o una pregunta. |

Cada fragmento guarda su propia transcripción. Para comparar, mantené la misma frase y el mismo
modelo. Escuchá las pausas y cómo terminan las preguntas. El parecido y el acento pueden variar.

[**Ver la guía de grabación y comparación**](docs/uso.md)

## Recorrido visual

![Panel de muestras con la guía de lectura y el control del tamaño del texto](docs/screenshots/desktop-studio.png)

## Ayuda

| Qué pasa                | Cómo resolverlo                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| El navegador no graba   | Revisá el permiso del micrófono para el sitio local y la entrada de audio elegida en Windows.       |
| El motor figura apagado | Cerrá el estudio, ejecutá `npm run prepare:cpu` y volvé a abrirlo con `npm start`.                  |
| No puedo generar        | Revisá la autorización, la descarga del modelo y la transcripción guardada del fragmento actual.    |
| La primera frase tarda  | La carga inicial puede llevar varios minutos en CPU. Revisá el historial antes de volver a generar. |
| El estudio no abre      | Confirmá que la compilación terminó y que los puertos locales 15176, 15177 y 27494 estén libres.    |

### Privacidad y uso de las voces

Usá tu voz o una voz que tengas permiso para utilizar. Podés revocar la autorización desde
**Muestras**. Las grabaciones, transcripciones y generaciones quedan en la carpeta local `.runtime`.
Mantenela fuera de las copias que compartas. Antes de publicar audio, consultá las condiciones del
[modelo elegido](https://github.com/QwenLM/Qwen3-TTS).

## Desarrollo

El código de la aplicación está en `apps/voice-studio`. Si trabajás con Git, cerrá la aplicación
antes de actualizarla. Después de incorporar cambios, ejecutá las comprobaciones desde la raíz.

```sh
npm ci
npm run typecheck
npm test
npm run build
```
