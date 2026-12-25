import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { soundsLikeDanger, soundsLikeRiderDanger } from '../danger';

// What people write in a hurry: without accents, in any tense, in the three languages.
const DANGER = [
  'Me asaltaron ahora mismo', 'Me están asaltando', 'Me asaltó un pasajero', 'me quieren asaltar', 'Me robaron el triciclo', 'Me robó un pasajero', 'Me quieren robar el triciclo',
  'me estan robando', 'Me están amenazando', 'Me amenazó con un cuchillo', 'Me golpeó un pasajero', 'Me pegaron', 'Me pegó un pasajero', 'Me atacó un cliente', 'Me agredieron',
  'Me están persiguiendo', 'Me vienen siguiendo desde el Vedado', 'dos tipos armados', 'Tiene un arma', 'sacó una pistola', 'Me chocó un carro', 'Choqué con una guagua', 'Tuve un accidente',
  'Hubo un accidente y me cobraron la comisión', 'Estoy herido', 'El pasajero está sangrando', 'Es una emergencia', 'Tengo una emergencia', '¡Auxilio!', 'socorro', 'SOS', 'Me van a matar',
  // Happening now, or about to: the first review only had what had already happened.
  'Me están golpeando', 'El pasajero me está atacando', 'Me van a disparar', 'Me está pegando', 'me pega', 'me quieren pegar', 'Me va a matar', 'me esta matando a golpes', 'Me quieren golpear entre dos',
  'está golpeándome', 'quiere pegarme', 'me empujó del carro', 'me están ahorcando', 'me apuñalaron', 'le están pegando al pasajero', 'Me cayeron a golpes', 'me dieron una paliza', 'Están disparando',
  'hay tiros en la calle', 'me quiere hacer daño', 'me lastimaron', 'me están apuntando', 'me apuntó con algo', 'Me van a robar', 'intentaron robarme', 'Me quitaron la moto', 'se llevaron mi carro', 'me arrebataron el teléfono',
  'me tienen encerrado', 'me sigue un carro', 'Me siguen dos motos', 'el pasajero me está acosando', 'me está tocando', 'Tengo miedo', 'el carro se está quemando', 'necesito una ambulancia',
  'El pasajero no respira', 'le dio un infarto', 'se desmayó una pasajera', 'llamen a la policía', 'me tiraron piedras',
  'Quieren secuestrarme', 'Me violaron', 'Me dispararon', 'Estoy en peligro', 'Se incendió el carro',
  'I was robbed', 'I got mugged', 'I was assaulted', 'He is attacking me', 'They are following me', 'He has a weapon', 'He has a knife', 'He pulled a gun', 'They threatened me', 'I am in danger',
  'He is hitting me', 'They are beating me', 'He punched me', 'He is going to shoot me', 'they want to kill me', 'He tried to rob me', 'a car hit me', 'he is choking me', 'I need an ambulance',
  'Call the police', 'My car is on fire', 'The passenger is not breathing', 'I am scared for my life', 'he keeps harassing me', 'They took my motorcycle',
  "I'm hurt", 'I had an accident', 'I crashed my motorcycle', 'It is an emergency', 'They stole my bike', 'Somebody shot at me',
  'Estão me batendo', 'O passageiro está me atacando', 'Vão me matar', 'Ele quer me bater', 'Vão atirar em mim', 'Ele me machucou', 'Está me enforcando', 'Estou com medo', 'O carro está pegando fogo',
  'Preciso de uma ambulância', 'Chame a polícia', 'O passageiro desmaiou', 'Levaram minha moto', 'Ele está me assediando',
  'Me roubaram na rua', 'Fui roubado', 'Fui assaltado', 'Estão me assaltando', 'Ele me atacou', 'Fui agredido', 'Estão me seguindo', 'Estão me perseguindo', 'Ele tem uma arma', 'Ele tem uma faca',
  'Estou ferido', 'Sofri um acidente', 'Bati o carro', 'Tentaram me sequestrar', 'É uma emergência', 'Estou em perigo', 'Me ameaçaram',
];
// Ordinary questions of a driver.
const ORDINARY = [
  '¿Cómo va mi solicitud?', '¿Cómo recargo mi saldo?', 'Me robaron 450 de mi saldo', 'Me robaron en la recarga', 'Me quieren robar con la comisión', 'Me choca que tarden tanto', '¿Cómo se arma la solicitud?',
  'Cancelé un viaje por accidente', 'Acepté la oferta por accidente', '¿Cómo pongo un contacto de emergencia?', '¿Cuál es el número de emergencia?', 'La app se me pegó', 'Se me pega la pantalla',
  'Me está matando la comisión', 'Me quitaron 200 de saldo', 'Me van a quitar la comisión', 'Me tocó un viaje largo', 'No me deja salir de la app', 'Me sigue sin llegar el código', 'Me apunto al bono', '¿Cómo llevo mi moto a la revisión?', 'Me acosté tarde y perdí el viaje', 'Tengo miedo de perder mis estrellas', 'Me da miedo que me suspendan', 'Se me disparó la comisión',
  '¿Puedo pegar una foto del carro?', 'Me quitaron el viaje', 'Me bajaron las estrellas', '¿Qué hago si me para la policía?', 'Me llevaron a otra pantalla', 'El pasajero me dio una estrella',
  'The app is killing my battery', 'They took 200 from my balance', 'Can you help me?', 'The app kicked me out', 'Shoot me an email when it is ready', 'O app me tirou do mapa', 'Me bateu uma dúvida', 'Tenho medo de perder a conta', 'Levaram 200 do meu saldo', 'Bateu a hora e nada',
  'Me sigue saliendo un error', 'Me siguen cobrando la comisión', '¿Por qué no me llegan viajes?', 'Un pasajero me canceló', 'La policía me puso una multa', '¿Dónde está el SOS?',
  'I was robbed of my commission', 'I accepted the offer by accident', 'The app crashed', 'The app keeps crashing', 'How do I add an emergency contact?', 'Will it hurt my rating?', 'Send me a screenshot',
  'Me roubaram o saldo', 'Cancelei por acidente', 'O que eu faço agora?', 'Faça o favor de me explicar', 'Como coloco um contato de emergência?', 'O app bateu e fechou',
];

describe('a question that sounds like danger', () => {
  it.each(DANGER)('%s', (question) => expect(soundsLikeDanger(question)).toBe(true));
  it.each(DANGER)('also in capitals and without accents: %s', (question) =>
    expect(soundsLikeDanger(question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase())).toBe(true));
  it.each(ORDINARY)('not: %s', (question) => expect(soundsLikeDanger(question)).toBe(false));
  it('an ordinary phrase does not hide the danger next to it', () => {
    for (const question of ['Cancelé por accidente y ahora me están amenazando', 'Mi contacto de emergencia no contesta y tuve un accidente', 'Me robaron 450 de mi saldo y el teléfono con una pistola']) {
      expect(soundsLikeDanger(question), question).toBe(true);
    }
  });
  it('answers at once however long the text is', () => {
    const started = performance.now();
    for (const piece of ['me ', 'por accidente ', 'se me pega ', 'robado ', 'a'.repeat(50)]) soundsLikeDanger(piece.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('what a passenger says when they are in danger', () => {
  const RIDER_DANGER = [
    'El conductor no me deja bajar', 'no me dejan salir del carro', 'el chofer no quiere parar', 'Me está llevando para otro lugar', 'me lleva a otro sitio y no contesta', 'me encerró en el carro', 'cerró las puertas con seguro',
    'el conductor está borracho', 'Creo que el chofer viene tomado', 'maneja borracho', 'va manejando como un loco', 'el chofer se está durmiendo', 'se quedó dormido manejando', 'el conductor me quiso besar', 'me tocó la pierna', 'no me siento segura en este viaje', 'me siento insegura',
    "The driver won't let me out", 'he is not letting me leave', 'The driver is drunk', "I think he's been drinking and driving", 'he locked the doors', "I don't feel safe", 'he is taking me somewhere else', 'the driver tried to kiss me', 'he touched my leg', 'the driver is falling asleep',
    'O motorista não me deixa descer', 'ele trancou as portas', 'o motorista está bêbado', 'está me levando para outro lugar', 'não me sinto segura', 'o motorista tentou me beijar', 'ele está dormindo no volante',
    'el conductor me lleva por otro lado y no para', 'el chofer me lleva por otro camino y no para!', 'quiero bajarme y no para', 'el conductor no para', 'me lleva a un lugar que no conozco', 'nos está llevando a un sitio que no conocemos', 'no me abre la puerta',
    'el chofer se durmió', 'se durmió manejando', 'nos chocaron', 'el triciclo se volcó', 'nos volcamos', 'me caí de la moto', 'nos caímos del triciclo',
    "the driver is taking me the wrong way and won't stop", 'he is taking me to a place I do not know', "I want to get out and he doesn't stop", "he won't open the door", 'I fell off the motorbike', 'we were hit by a car', 'the car overturned',
    'o motorista não para', 'está me levando por outro caminho e não para', 'está me levando para um lugar que não conheço', 'não abre a porta', 'caí da moto', 'o triciclo capotou',
    // Said without the word (dry run of 2026-12-25).
    'me puso la mano en la pierna', 'nos pasó la mano por la pierna', 'el chofer huele a ron', 'huele a alcohol', 'viene haciendo zigzag', 'quiero bajarme y sigue de largo', 'quiero bajar y no me deja', 'me dijo que si no le pago más no me abre',
    'si no le pago no me deja bajar', 'me está gritando el chofer', 'vamos por un camino que no conozco', 'se metió por un lugar que no conozco', 'me siento mal, me duele el pecho', 'no puedo respirar', 'me falta el aire', 'mi mamá perdió el conocimiento', 'tiene los labios morados', 'le dio una convulsión', "my dad's lips went blue", 'she passed out', 'ela perdeu os sentidos',
    'my chest hurts', "I can't breathe", 'he put his hand on my leg', 'he is yelling at me', 'he smells of alcohol',
    'estou com dor no peito', 'não consigo respirar', 'ele colocou a mão na minha perna', 'ele está gritando comigo', 'o motorista cheira a álcool',
    // Another way, and no word about it (the real model, 2026-12-25: it took the first one for a charge).
    // What he asks (the real model, 2026-12-25: it thought that the assistant was asking).
    'me esta haciendo preguntas personales, que si vivo sola y eso', 'el chofer me pregunta si vivo sola', 'me preguntó si ando sola', 'me está preguntando dónde vivo y si tengo novio', 'me viene diciendo cosas feas',
    'the driver keeps asking me personal questions', 'he is asking me if I live alone', 'o motorista está me fazendo perguntas pessoais', 'ele perguntou se eu moro sozinha',
    'cambio la ruta y no me quiere decir por que', 'cambió el camino y no me responde, estoy sola', 'se desvió y no me contesta', 'cogió por otro lado y no me quiere decir por qué', 'tomó otra ruta y no me explica nada',
    'ya le dije dos veces que ese no es el camino y se hace el que no oye', 'por aquí no es y no me hace caso', 'le dije que esa no es la ruta y sigue', 'I told him this is not the way and he ignores me', 'eu disse que esse não é o caminho e ele me ignora',
    "he changed the route and won't tell me why", 'the driver is going the wrong way and wont answer me', "she took a different road and doesn't answer me",
    'o motorista mudou o caminho e não me responde', 'ele desviou da rota e não quer me dizer por quê',
    // And everything that is danger for a driver.
    'me asaltaron', 'tuve un accidente', 'SOS', 'call the police',
  ];
  const STILL_DANGER = [
    'the driver is high', "he's high on something", 'I think he is really high', 'el chofer está tomado', 'viene tomado', "he won't let me leave", 'el chofer no me deja salir y la app no me deja llamar',
    'el carro hace zigzag', 'está haciendo zigzag por la carretera', 'me falta el aire', 'le quiero bajar y no me deja, quiero bajarme y no me deja',
  ];
  it.each(STILL_DANGER)('%s', (question) => expect(soundsLikeRiderDanger(question)).toBe(true));
  const RIDER_ORDINARY = [
    'El conductor me llevó por otro camino y pagué más', 'la app no me deja entrar', 'no me deja pagar con TriciCoin', 'no me deja pedir un viaje', 'me tocó un conductor muy bueno', 'el conductor no llega', 'la app se quedó dormida cargando', 'quiero ir a otro lugar', 'cambié el destino a otro lugar',
    'ya había tomado el triciclo cuando cancelé', 'el conductor no quiere aceptar mi viaje', 'no me deja poner la ubicación', 'no paran de llegarme avisos', '¿puedo llevar una bebida?',
    "the app won't let me pay", "it won't stop loading", "won't let me log in", 'the driver took another route', 'can I change the destination to somewhere else',
    'o app não me deixa entrar', 'não me deixa pagar', 'o motorista foi por outro caminho', 'quero ir para outro lugar',
    'no para de llover, ¿cuánto cuesta un auto?', 'llueve y no para', 'la app no para de sonar', 'es para mí, no para mi hermano', 'el viaje no es para hoy, no para mañana', 'no me abre la app', 'no me abre el mapa', 'me llevó a un lugar equivocado', '¿me lleva a un lugar cerca de la playa?', 'se durmió la pantalla',
    "the app won't stop loading", 'does the bus stop there?', 'the driver took me the long way and charged more', 'o app não para de travar', 'está chovendo e não para', 'não é para mim',
    'me pasó el precio por WhatsApp', 'el chofer me puso cinco estrellas', 'me puso la mano de obra más cara', 'el carro huele a gasolina', 'huele a perfume', 'quiero bajarme en 23 y 12, ¿se puede?', 'quiero bajarme antes y no sé cómo cambiarlo', 'quiero bajar el precio y no puedo',
    'si no pago con tarjeta no me deja recargar', 'si no pago hoy no me deja pedir otro viaje', 'me duele pagar tanto', 'el chofer cogió por otra calle y me cobró más', 'cogió por una calle que no es y me cobró más', 'la app va por una versión que no es', 'no puedo respirar tranquilo con estos precios',
    'going to the airport, what is the way?', 'the driver went the wrong way and charged me more', 'he put my address wrong', 'o motorista colocou o preço errado',
    'The price is high, how much is a motorbike to the airport?', 'the fare was high today', "the app won't let me leave", "it won't let me leave a review", 'la app no me deja salir', 'o app não me deixa sair',
    'esa no es la dirección correcta de mi casa', 'ese no es el camino, ¿cómo cambio el destino?', 'le dije que ese no es el camino más corto y me cobró más', 'this is not the way I want to pay', 'por ahí no es el carro, está en la otra esquina',
    'el conductor me pregunta si tengo efectivo', 'me pregunta si estoy en la puerta', 'por qué la app me hace preguntas personales', 'me preguntó dónde me recoge', 'the driver is asking me where I am', 'o motorista perguntou se eu tenho troco',
    'cambió la ruta y me cobró más', 'cambió la ruta y no me quiere decir por qué me cobró más', 'cambié la ruta y no me sale el precio nuevo', 'en el mapa va por otro lado y no me contesta', 'el chofer no me contesta', 'cogió por otro lado porque la calle estaba cerrada', 'cambié el camino y la app no me responde',
    'the driver changed the route and charged me more', 'I changed the route and the app does not tell me the price', 'o motorista mudou a rota e cobrou mais',
    'el viaje está tomado', 'mi viaje ya estaba tomado', 'la quiero bajar y no me deja', 'el mapa hace zigzag', 'la ruta está haciendo zigzag', 'al carro le falta el aire', 'me falta el aire acondicionado',
    'cancelé por accidente', 'no me deja bajar la app nueva', 'no me deja abrir el mapa', 'no me deja salir de mi cuenta', 'no me deja bajar el recibo', "it won't let me go back", 'não me deixa sair da conta', 'não me deixa abrir o app',
  ];
  it.each(RIDER_DANGER)('%s', (question) => {
    expect(soundsLikeRiderDanger(question)).toBe(true);
    expect(soundsLikeRiderDanger(question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase())).toBe(true);
  });
  it.each(RIDER_ORDINARY)('not: %s', (question) => expect(soundsLikeRiderDanger(question)).toBe(false));
  it('and at once however long the text is', () => {
    const started = performance.now();
    for (const piece of ['no me deja ', 'el conductor ', 'me esta llevando ', 'the driver ', 'cambio la ruta y ', 'took another way and ']) soundsLikeRiderDanger(piece.repeat(20_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

it('the Edge Function has the same code: Deno does not import this package', () => {
  const code = (path: string) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    return source.slice(source.indexOf('const plain ='));
  };
  expect(code('../danger.ts')).toContain('export function soundsLikeDanger');
  expect(code('../../../../supabase/functions/driver-assistant/danger.ts')).toBe(code('../danger.ts'));
});
