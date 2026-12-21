import type { Locale } from './i18n';

export const captureLimit = 120;

export function clock(seconds: number): string {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

// A reading aid only. The saved transcript must match the actual take.
export const rioplatense = {
  title: 'Una charla entre amigos',
  help: 'Hablá como cuando mandás un audio. Hacé las pausas que te salgan y cambiá las palabras que no usarías. Si improvisás, transcribí lo que realmente dijiste.',
  paragraphs: [
    'Che, ¿cómo andás? Recién salgo de casa. ¿Vos ya llegaste o venís en camino? Mirá que al final cambiamos de lugar. ¿Te acordás del café que está a la vuelta de la plaza? Bueno, nos vemos ahí.',
    'No sabés lo que me pasó ayer. Salí con el paraguas porque se venía una tormenta bárbara. ¿Y sabés qué? Ni una gota. Eso sí, en cuanto lo dejé en casa, se largó a llover.',
    'Si querés, mañana pasá un rato y te muestro cómo quedó. A mí me gusta, pero hay algo que todavía no me termina de cerrar. ¿Vos qué decís? ¿Lo dejamos así o le damos otra vuelta?',
    'Bueno, dale. Avisame cuando estés cerca y bajo a abrirte. No te apures, que hay tiempo. Ah, y si pasás por la panadería, ¿me traés un par de medialunas? Yo preparo el mate.',
  ],
};

export const readings = {
  es: {
    title: 'Una mañana en la estación',
    qwen: 'Probar con Qwen',
    size: 'Tamaño del texto',
    save: 'Descargar toma completa',
    help: 'Leé a tu ritmo. Podés parar al terminar cualquier párrafo. Guardá la toma completa y elegí el tramo más claro para probar la voz.',
    paragraphs: [
      'Hoy me desperté antes de que sonara el reloj. En la cocina ya entraba el sol y, por la ventana abierta, se escuchaba el ruido de una bicicleta. Preparé un café, miré la hora y pensé que todavía tenía tiempo de pasar por la panadería de la esquina.',
      '¿Te acordás de la estación vieja, la que queda cruzando el puente? Volví esta mañana después de casi quince años. El quiosco sigue en el mismo lugar. Cambiaron los bancos de madera y ahora hay un jardín con jazmines, pero el reloj enorme del andén sigue marcando las nueve y cuarto.',
      'De pronto alguien gritó mi nombre. ¡Qué sorpresa! Era Julia, con una mochila azul al hombro y dos pasajes en la mano. Me preguntó si quería acompañarla hasta el río. Dudé unos segundos. Tenía planes para la tarde, aunque ninguno me entusiasmaba tanto como ese viaje.',
      'Al final subimos al último vagón. Cuando el tren empezó a moverse, apoyé la frente contra el vidrio y vi cómo las casas se iban haciendo cada vez más chicas. Recién entonces me di cuenta de que todavía llevaba en el bolsillo la lista de compras.',
    ],
  },
  en: {
    title: 'A morning at the station',
    qwen: 'Try with Qwen',
    size: 'Text size',
    save: 'Download full take',
    help: 'Read at your own pace. Stop after any paragraph. Save the full recording and choose the clearest passage for your voice test.',
    paragraphs: [
      'I woke up a few minutes before my alarm went off. The first light of the day was already reaching the kitchen table. Through the open window I could hear a bicycle bell. I made coffee and decided I had time to stop at the bakery around the corner.',
      'Do you remember the old station across the bridge? I went back this morning for the first time in almost fifteen years. They replaced the wooden benches and planted jasmine along the fence. The big clock above the platform still says a quarter past nine.',
      'Suddenly I heard someone call my name. What a surprise! There was Julia with a blue backpack over one shoulder and two tickets in her hand. Would I like to join her for a trip to the river? I thought about it for a moment and smiled.',
      'We found two seats in the very last car. As the train began to move, I leaned against the glass and watched the houses grow smaller and smaller. Only then did I remember the shopping list that was still folded up in my pocket.',
    ],
  },
  pt: {
    title: 'Uma manhã na estação',
    qwen: 'Testar com Qwen',
    size: 'Tamanho do texto',
    save: 'Baixar gravação completa',
    help: 'Leia no seu ritmo. Pare ao terminar qualquer parágrafo. Salve a gravação completa e escolha o trecho mais claro para testar a voz.',
    paragraphs: [
      'Hoje acordei antes de o despertador tocar. O sol já entrava pela janela da cozinha e dava para ouvir a campainha de uma bicicleta na rua. Preparei um café, olhei as horas e achei que ainda dava tempo de passar na padaria da esquina.',
      'Você se lembra da velha estação do outro lado da ponte? Voltei lá esta manhã depois de quase quinze anos. Trocaram os bancos de madeira e plantaram um jardim de jasmins. O relógio enorme da plataforma continua marcando nove e quinze.',
      'De repente, alguém chamou meu nome. Que surpresa! Era a Júlia, com uma mochila azul no ombro e duas passagens na mão. Ela me perguntou se eu queria ir até o rio. Pensei um pouco. Eu tinha planos para a tarde, mas a viagem parecia muito mais interessante.',
      'Acabamos entrando no último vagão. Quando o trem começou a andar, encostei a testa no vidro e vi as casas ficando cada vez menores. Só então percebi que a lista de compras ainda estava dobrada dentro do meu bolso.',
    ],
  },
} satisfies Record<
  Locale,
  {
    title: string;
    qwen: string;
    size: string;
    save: string;
    help: string;
    paragraphs: string[];
  }
>;
