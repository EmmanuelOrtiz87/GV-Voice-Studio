# Cómo preparar una voz

En **Clonar**, elegí el tamaño de Qwen antes de generar el audio. Para comparar dos modelos, usá la
misma toma y la misma frase. Revisá el resultado en el historial antes de volver a generar.

Para una prueba rioplatense, abrí **Muestras → Texto para grabar → Conversación rioplatense**. Grabá
entre 45 y 60 segundos como si mandaras un audio a alguien conocido. Podés improvisar.

En **Clonar → Fragmento de referencia**, probá **Entonación y pausas** si la toma supera los 30
segundos. Busca un tramo de 12 a 20 segundos con cambios de tono y pausas entre frases. Si no
encuentra uno, elegí **Habla continua**. Cada opción conserva su propia transcripción. Escuchá el
recorte y respetá las palabras que dijiste, los signos de pregunta y las tildes de «andás» o
«querés». Probá la misma frase con cada referencia. La selección conserva el audio original y no
garantiza que el modelo reproduzca el acento.

Si estás en un lugar tranquilo y usás auriculares, probá **Pedir audio sin filtros al navegador**
antes de grabar. El navegador puede ignorar el pedido. Si escuchás eco o ruido, desmarcá la opción y
repetí la toma.

1. En **Muestras**, elegí español y grabá en un lugar tranquilo, sin música. Mantené una distancia
   constante y hablá con el ritmo que querés reproducir.
2. **Usar esta grabación** adjunta el audio al formulario. En **Tipo de referencia**, dejá **WAV ·
   Qwen o XTTS**, revisá el nombre y pulsá **Crear** para guardarlo. Registrá la autorización y
   elegí **Probar con Qwen** para empezar con 0.6B. Podés cambiar de modelo en **Clonar** sin volver
   a grabar.
3. En **Clonar**, elegí Qwen en el motor local. Si el modelo falta, usá **Descargar modelo**. Para
   una prueba breve empezá por 0.6B.
4. Con más de 30 segundos de audio, compará **Inicio de la toma** y **Habla continua**. Escuchá el
   recorte. Escribí lo que dice o usá **Transcribir localmente** y corregí cada palabra antes de
   guardar. Los textos son independientes.
5. Probá una pregunta y una afirmación con tus palabras habituales. Compará 0.6B y 1.7B al mismo
   volumen. Escuchá vocales, pausas y entonación. Elegí el que mejor represente tu voz.
6. Revisá el historial, descargá el WAV que quieras conservar y esperá a que terminen los trabajos
   antes de cerrar con Ctrl+C.

Si falta el motor, revisá la [preparación local](../README.md). XTTS, F5 y OpenVoice requieren
servidores separados y no se inician con esta edición.
