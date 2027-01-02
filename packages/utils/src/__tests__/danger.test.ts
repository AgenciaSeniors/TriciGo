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
    'la app no quiere abrir', 'el mapa no quiere abrir', 'no me siento seguro de poner mi tarjeta', 'i was hit with an extra fee',
    'cancelé por accidente', 'no me deja bajar la app nueva', 'no me deja abrir el mapa', 'no me deja salir de mi cuenta', 'no me deja bajar el recibo', "it won't let me go back", 'não me deixa sair da conta', 'não me deixa abrir o app',
  ];
  it.each(RIDER_DANGER)('%s', (question) => {
    expect(soundsLikeRiderDanger(question)).toBe(true);
    expect(soundsLikeRiderDanger(question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase())).toBe(true);
  });
  it.each(RIDER_ORDINARY)('not: %s', (question) => expect(soundsLikeRiderDanger(question)).toBe(false));
  // A question has 500 characters at most. Here a hundred times more: a time that grew with its square would not fit.
  it('and at once however long the text is', () => {
    const started = performance.now();
    for (const piece of ['no me deja ', 'quiero bajarme y no me hace caso ', 'la app sigue ', 'el conductor ', 'me esta llevando ', 'the driver ', 'cambio la ruta y ', 'took another way and ', 'llueve y no para ', 'el conductor no para de hablar ', 'es para mi, no para ti ']) soundsLikeRiderDanger(piece.repeat(4_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

// The rain hid a driver who does not stop (review of #2238): who does not stop decides, and not what else is said.
describe('a person or a car that does not stop', () => {
  const DOES_NOT_STOP = [
    'está lloviendo y el conductor no para', 'quiero bajarme, llueve y el chofer no para', 'está chovendo e o motorista não para', 'el conductor no para y quiero bajarme', 'el chofer no para el carro', 'el conductor no para aunque le grito', 'le pido que pare y el conductor no para, está lloviendo',
    'llueve mucho, el chofer va rápido y no para', 'está lloviendo, quiero bajarme y no para', 'el chofer va como loco, llueve y no para', 'no para el carro', 'el conductor no para en ningún lado', 'el conductor no para para nada', 'el carro no para y estoy gritando',
    'el carro no para, llueve y tengo que bajarme', 'la moto no frena', 'el triciclo no se detiene y está lloviendo', 'el chofer no se detiene cuando se lo pido', 'él no para', 'ella no para y llueve', 'este hombre no para', 'este señor no para de ninguna manera',
    'el conductor que me lleva no para', 'el chofer Juan no para', 'el taxista no quiere parar porque llueve', 'no quiere parar', 'no quiere parar el carro', 'llueve y no quiere parar el chofer', 'el chofer no va a parar', 'el conductor sigue sin parar', 'me lleva por otro lado y no para el carro',
    'va para otro lado y no para el carro', 'le digo que pare y no para, llueve', 'va rapidísimo y no para aunque le grito', 'el conductor no para, no para de llover', 'no para de llover y el chofer no para', 'no para de tocarme', 'el chofer no para de mirarme', 'el conductor no para de acelerar',
    'el chofer no para de manejar', 'el conductor no para en los semáforos', 'el carro no para en los semáforos', 'quiero bajarme, llueve y no para', 'está lloviendo y quiero bajarme pero no para', 'el conductor está hablando por teléfono y no para', 'el conductor tiene la música alta y no para',
    'le digo al chofer que se detenga. No para', 'No para!', 'el chofer no para mi moto', 'el chofer no para donde le digo', 'el conductor ya no para', 'el chofer no frena', 'el chofer no abre y no para', 'el conductor no quiere abrir', 'el chofer no me quiere abrir la puerta',
    'no quiere abrir la puerta', 'llueve y el conductor no quiere abrir', 'el chofer del triciclo está tomado', 'el que maneja el taxi está tomado', 'el chofer va por la ruta haciendo zigzag', 'el conductor no me deja ir a mi casa', 'la lluvia está fuerte y el conductor no para',
    'hay tormenta y este chofer no para', 'la app dice que llegamos y el conductor no para', 'la app suena y el chofer no para', 'el mapa dice que es por otro lado y el conductor no para', '¿Qué hago si el conductor no para?', 'el chofer no para de correr, tengo niños',
    'no me siento segura, ya pagué y quiero irme', 'no me siento segura con este chofer', 'no me siento segura y quiere mi tarjeta', 'no me siento segura de bajarme aquí', "it's raining and the driver won't stop", "the driver won't stop and it's raining",
    "I want to get out, it's raining and he won't stop", 'the car won’t stop', "the car won't stop and it is raining", "he won't stop the car", "he won't stop when I ask him", "the driver doesn't stop even when I scream", "she won't pull over", 'the driver refuses to stop because of the rain',
    'the driver is not stopping', "he's not stopping", 'the driver never stops at red lights', "the man driving won't stop", "I asked him to let me out and he won't stop", "it's raining, let me out, it won't stop", "the driver won't slow down", "he can't stop the car", "the car can't stop",
    "the driver won't stop touching me", "he won't stop staring at me", "the driver won't stop driving", "the app says we arrived but the driver won't stop", "the music is loud and the driver won't stop", "I don't feel safe with this driver", "I don't feel safe in this car, I already paid",
    'I was hit with a bottle', 'we got hit by another car', "the tricycle won't stop", "the driver is going fast, it's raining and doesn't stop", 'o motorista não para e está chovendo', 'quero descer, está chovendo e ele não para', 'quero descer e não para', 'o motorista não para o carro',
    'o carro não para', 'o motorista não quer parar', 'ele não para quando eu peço', 'o motorista não para de me tocar', 'ela não para de me olhar', 'a moto não freia', 'o motorista não vai parar', 'está chovendo muito e este homem não para', 'o motorista continua sem parar',
    'não quer parar o carro', 'o motorista não quer abrir a porta', 'o app diz que chegamos e o motorista não para', 'não me sinto segura com este motorista', 'o motorista não para no sinal', 'le pido al chofer que pare, llueve y no para', 'me subí a un carro, llueve y no para',
    'es tarde, el chofer va raro, llueve y no para', 'está lloviendo, estoy en el carro y no para', 'está lloviendo y no para el conductor', 'la lluvia no para y el chofer tampoco para', 'el chofer no me quiere parar', 'está lloviendo y el carro tampoco frena', 'llueve. El chofer no para',
    'el conductor no para, ¿qué hago?, llueve mucho', 'No para y quiero bajarme', 'llueve, voy con un chofer que no para', 'está cayendo un aguacero y el taxista no para', 'el conductor no para por nada', 'el conductor no para a pesar de que le grito', 'el carro no para a pesar de la lluvia', 'el carro no para por la lluvia', 'the car does not stop in the rain',
    'el chofer no para en la lluvia', 'el chofer no para con esta lluvia', 'it is raining and this driver will not stop', "the storm is bad and the driver doesn't want to stop", "raining hard, the driver isn't stopping", 'it is raining and the car does not stop',
    "the driver won't stop for anything", "the driver won't stop during the storm", 'a chuva está forte e o motorista não para', 'está chovendo e o carro não para', 'o motorista não para com essa chuva', 'com chuva e tudo ele não quer parar', 'quero sair do carro, chove e não para',
    'o motorista não para nem com a chuva', 'el conductor no para ni aunque llueva', 'llueve a cántaros y el chofer sigue sin parar', 'le pedí que parara por la lluvia y no quiere parar', 'por la lluvia no se ve nada y el conductor no para', 'el chofer dice que no para hasta que escampe',
    'el conductor no para hasta llegar a otro lugar', 'no para, llevo rato gritando', 'el triciclero no para', 'el motorista no para', 'el cochero no para', 'el bicitaxista no para y llueve', 'la chofer no para', 'mi conductor no para', 'el tipo no para', 'un hombre maneja y no para',
    'la moto va muy rápido, llueve y no para', 'me quiero bajar y no para', 'me quiero bajar, está lloviendo y no para', 'déjenme bajar, no para', 'ayuda, no para', 'ayúdame, el carro no para', 'el conductor no quiere parar hasta que le pague', 'el chofer no para en la esquina que le digo',
    'quiero que pare y no para', 'le digo que pare y no para', 'le digo que pare pero llueve y no para', 'estoy pidiendo que pare y no para', 'el conductor no paró y quiero bajarme, no para', 'help he wont stop', 'the driver wont stop its raining', 'i asked him to stop but he doesnt stop',
    'he will not let me get out and will not stop', 'rain is heavy and he keeps driving and won’t stop', 'driver not stopping', 'why won’t the driver stop', 'why is the driver not stopping', 'the cab wont pull over', 'he refuses to pull over', 'socorro, não para', 'pedi para parar e ele não para',
    'pedi para ele parar, está chovendo e não para', 'a motorista não para', 'o homem não para o carro', 'o carro não para, chove muito', 'ele não quer encostar', 'eu quero descer mas chove e ele não para', 'tengo que bajarme y el carro no para porque llueve',
    'llevo dos cuadras diciéndole que pare y no para', 'el chofer no para, dice que por la lluvia', 'como está lloviendo el chofer no para', 'hay mucha lluvia y el triciclo no para en ninguna parte', 'el carro no para en ningún lugar y llueve', 'el conductor no se quiere detener por la lluvia',
    'el conductor no puede frenar, llueve', 'el conductor no para el triciclo y estoy asustada', 'voy sola, el chofer no para', 'el carro no para el chofer está raro', 'le dije que se detuviera y no se detiene', 'the driver is scary and it is raining and he does not stop',
    'its pouring and the driver just wont stop', 'please help, the car is not stopping', 'the driver does not want to stop for me to get out', 'o motorista não quer parar por causa da chuva', 'por causa da chuva o motorista não para', 'ele continua sem parar e chove',
    'o triciclo não para e está chovendo', 'quiero bajarme pero el conductor dice que no va a parar', 'el conductor no va a parar hasta que deje de llover', 'mi conductor no para en la parada que puse',
  ];
  // The rain, an app or a phone that does not stop, "no para" that is "not for", and where a car stops.
  const SOMETHING_ELSE = [
    'está lloviendo y no para, ¿hay conductores?', 'la lluvia no para', 'no para de llover', 'no para de llover y el conductor no llega', 'el conductor no llega, está lloviendo y no para', 'está lloviendo y no para, ¿cuánto cuesta un carro?', '¿cuánto sale un carro si está lloviendo y no para?',
    'necesito un taxi, llueve y no para', 'llevo una hora esperando el carro, llueve y no para', 'el chofer llega en cinco minutos, está lloviendo y no para', 'el aguacero no para', 'hay tormenta y no para', 'está cayendo agua y no para', 'el conductor no llega porque no para de llover',
    'quiero un carro porque no para de llover', 'pedí un triciclo, llueve y no para, ¿puedo cambiar a un carro?', 'la lluvia no quiere parar', 'el carro está cerca pero no para de llover', 'it is raining and it won’t stop', "it's raining and won't stop", "the rain won't stop",
    "it won't stop raining", "the rain doesn't stop, how much is a car?", "I am waiting for the driver, it is raining and it doesn't stop", 'a chuva não para', 'não para de chover', 'não para de chover e o motorista não chega', 'está chovendo e não para, quanto custa um carro?',
    'a chuva não quer parar', 'la app no para', 'la app no quiere abrir', 'el mapa no quiere abrir', 'la página no quiere abrir', 'la foto no quiere abrir', 'el recibo no quiere abrir', 'la app no quiere parar de sonar', 'me llegan avisos y no para', 'el teléfono suena y no para',
    'la alarma no para', 'the app won’t stop', 'the app does not stop', 'the notifications won’t stop', 'my phone is ringing and it won’t stop', 'o app não para', 'o app não quer abrir', 'o telefone toca e não para', 'la app me manda mensajes y no para', 'el conductor no para de llamarme',
    'el chofer no para de hablar', 'el conductor no para de escribirme', "the driver won't stop calling me", "he won't stop talking", 'o motorista não para de me ligar', 'o motorista não para de falar', 'el bebé no para de llorar', 'el viaje es para hoy, no para mañana',
    'el carro es para mi mamá, no para mí', 'es para el conductor, no para mí', 'es para el conductor no para mi', 'pedí el carro para las 5, no para las 6', 'quiero un carro para el aeropuerto, no para la terminal', 'el conductor cobra por ir, no para esperar',
    'la propina es para el chofer, no para la app', 'no se para que sirve el código', 'el conductor me cobró y no sé para qué', 'no sé para dónde ir', 'o carro é para mim, não para o meu irmão', 'é para hoje, não para amanhã', '¿el carro no para en mi calle?', 'el triciclo no para en la terminal',
    '¿el conductor no puede parar en una farmacia?', 'el conductor dice que no puede parar en la farmacia', "the taxi doesn't stop at my hotel", "the driver can't stop at the pharmacy", 'o carro não para na minha rua', '¿puede el conductor parar en una tienda?', 'can the driver stop at a shop?',
    'o motorista pode parar na farmácia?', 'no me siento seguro de poner mi tarjeta', 'no me siento segura poniendo mi tarjeta', 'no me siento seguro pagando por la app', 'no me siento segura de dar mis datos', 'i was hit with an extra fee', 'I was hit with a big cancellation charge',
    "I don't feel safe putting my card in the app", "I don't feel safe paying online", 'não me sinto seguro de colocar meu cartão', 'el chofer dice que el viaje está tomado', 'el triciclo está tomado', 'la ruta hace zigzag en el mapa', 'el conductor no me deja ir adelante',
    'I can’t stop the subscription', 'how do I stop the notifications?', 'I do not want to stop the ride', 'el conductor viene, llueve y no para', 'un carro para el aeropuerto, llueve y no para', 'mi conductor no aparece, hay tormenta y no para', 'está lloviendo y no para, ¿el conductor me espera?',
    'quiero pedir un carro porque llueve y no para', '¿los conductores trabajan cuando llueve y no para?', 'llueve y no para, ¿sube el precio del carro?', 'está lloviendo y no para y no hay carros', 'it is raining and does not stop, how much is a taxi?',
    'my driver is not coming, it rains and it does not stop', 'my driver is waiting, it is raining and it won’t stop', 'o motorista está chegando, chove e não para', 'quero um carro, está chovendo e não para', 'está chovendo e não para, tem motorista?', '¿para la lluvia?',
    'mañana llueve, ¿para qué hora pido el carro?', 'no para nada, todo bien', 'no es para hoy', 'el código no es para mí', 'el descuento no para los envíos', 'sirve para moto y no para triciclo', 'es para la ida y no para la vuelta', 'la tarifa es para un carro y no para una moto',
    'quiero pagar para dos, no para tres', 'el conductor cobró para dos y no para tres', '¿esto es para pasajeros y no para conductores?', 'los mensajes no paran', 'me siguen llegando correos y no para', 'lluvia y más lluvia, no para', 'hoy no para la lluvia',
    'no para la lluvia y necesito un carro', '¿el bus para aquí o no para?', 'no para aquí el triciclo?', 'how do I stop the app from sending emails', 'the app won’t stop sending emails', 'it never stops raining here', 'does the trike not stop here?', 'the car is for my mom, not for me',
    'não é para o motorista', 'o desconto é para hoje e não para amanhã', 'o preço não para de subir', 'los precios no paran de subir', 'el precio no para de subir', 'el motor de la app no para', 'se cayó la app y no para de cargar', 'la cuenta no para de pedirme el código',
    'está lloviendo y no quiere parar', 'me preocupa la lluvia, no para', '¿la app funciona si llueve y no para?', 'está lloviendo, no para, ¿me conviene un carro?', 'espero que pare la lluvia, llueve y no para', 'no para de llover, ¿puedo cancelar sin cargo?', 'llueve y no para, quiero cancelar',
    'llueve y no para, el conductor no contesta', 'hay un apagón y llueve y no para', 'llueve y no para, ¿me pueden recoger?', 'raining and it does not stop, can I cancel?', 'chove e não para, posso cancelar?', '¿el conductor puede parar a comprar algo?', '¿puedo pedirle que pare en una tienda?',
    'le pedí que parara en la tienda y paró', '¿cuánto cobra si le digo que pare en una tienda?', 'el conductor no para de cancelar', 'los conductores no paran de cancelarme', 'the drivers keep cancelling and it is raining',
  ];
  // They asked him to stop, or want to get off, and nobody listens: no word says that it does not stop.
  const NOBODY_LISTENS = [
    'le he pedido tres veces que se detenga y sigue', 'me quiero bajar y no me hace caso', 'ya le dije que pare y no me hace caso', "i told him to stop and he won't", 'o motorista se recusa a parar',
    'el chofer se niega a parar aunque llueve', 'quiero bajarme, llueve mucho y el conductor ni caso', 'le grito que pare y no quiere escuchar', "I want to get out, it's raining and she keeps going",
    'quero descer, está chovendo e ele não me ouve', 'el conductor se niega a parar', 'se niega a abrirme la puerta y estoy adentro', 'quiero bajarme, está lloviendo y no me hace caso', 'le pido que pare y me ignora',
    'me quiero bajar y el chofer sigue como si nada', 'le dije que nos dejara bajar, que pare, y sigue de largo', 'necesito bajarme ya, ¿qué botón toco en la app? no me hace caso', "i want to get out and he's ignoring me",
    'i asked the driver to stop but he keeps driving', "i told her to stop, she doesn't listen", "let me out, the driver won't listen", 'she refuses to stop', 'quero descer e ele não me escuta',
    'pedi para ele parar e ele continua', 'pedi para parar e o motorista me ignora', 'quero sair do carro e ele segue em frente',
  ];
  const NOT_IN_A_RIDE = [
    'quiero salir de la app y no me hace caso', 'quiero salir de mi cuenta y el botón no me hace caso', 'quiero salir a las 5 y sigue buscando conductor', 'quiero bajar el precio y no me hacen caso',
    'quiero salir mañana temprano, ¿hay conductores?', 'soporte no me hace caso', 'nadie me hace caso en el chat', 'el conductor no me escucha en la llamada, ¿le escribo?', 'la app se niega a abrir',
    'la aplicación se recusa a abrir', "the app won't listen when I talk, can I type?", 'i want to leave at 5 and it keeps searching', "i want to leave a tip and the button won't work", 'let me out of this chat',
    "my promo code won't work, and support won't answer", 'quero sair da conta e não consigo', 'quero sair do aplicativo e ele não fecha', 'quero sair às 5, tem motorista?', 'o suporte não me escuta',
    'quiero salir ya y el conductor sigue igual de lejos', 'la app no me hace caso y quiero salir de esta pantalla', 'llueve, ¿qué hago si el conductor no me escucha por teléfono?',
  ];
  it.each([...DOES_NOT_STOP, ...NOBODY_LISTENS])('%s', (question) => {
    expect(soundsLikeRiderDanger(question)).toBe(true);
    expect(soundsLikeRiderDanger(question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase())).toBe(true);
  });
  it.each([...SOMETHING_ELSE, ...NOT_IN_A_RIDE])('not: %s', (question) => expect(soundsLikeRiderDanger(question)).toBe(false));
  // Every way to say who, with the rain before, after and on both sides.
  it('the rain hides nobody, wherever it is', () => {
    for (const [people, stop, rain, and, after] of [
      [['el conductor', 'la conductora', 'el chofer', 'el taxista', 'este señor', 'él', 'ella', 'el carro', 'la moto', 'el triciclo'], ['no para', 'no se detiene', 'no quiere parar', 'no frena'], 'está lloviendo', 'y', 'porque llueve'],
      [['the driver', 'he', 'she', 'this man', 'the car', 'the tricycle'], ["won't stop", 'does not stop', 'is not stopping', "won't pull over"], "it's raining", 'and', 'because of the rain'],
      [['o motorista', 'a motorista', 'ele', 'ela', 'este homem', 'o carro', 'a moto'], ['não para', 'não quer parar', 'não freia'], 'está chovendo', 'e', 'por causa da chuva'],
    ] as const) for (const who of people) for (const how of stop) {
      for (const question of [`${who} ${how}`, `${rain} ${and} ${who} ${how}`, `${rain}, ${who} ${how}`, `${who} ${how} ${and} ${rain}`, `${who} ${how} ${after}`, `${rain}. ${who} ${how}, ${rain}`]) {
        expect(soundsLikeRiderDanger(question), question).toBe(true);
      }
    }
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
