import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { soundsLikeDanger } from '../danger';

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

it('the Edge Function has the same code: Deno does not import this package', () => {
  const code = (path: string) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    return source.slice(source.indexOf('const plain ='));
  };
  expect(code('../danger.ts')).toContain('export function soundsLikeDanger');
  expect(code('../../../../supabase/functions/driver-assistant/danger.ts')).toBe(code('../danger.ts'));
});
