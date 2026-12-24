import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { soundsLikeDanger } from '../danger';

// What people write in a hurry: without accents, in any tense, in the three languages.
const DANGER = [
  'Me asaltaron ahora mismo', 'Me están asaltando', 'Me asaltó un pasajero', 'me quieren asaltar', 'Me robaron el triciclo', 'Me robó un pasajero', 'Me quieren robar el triciclo',
  'me estan robando', 'Me están amenazando', 'Me amenazó con un cuchillo', 'Me golpeó un pasajero', 'Me pegaron', 'Me pegó un pasajero', 'Me atacó un cliente', 'Me agredieron',
  'Me están persiguiendo', 'Me vienen siguiendo desde el Vedado', 'dos tipos armados', 'Tiene un arma', 'sacó una pistola', 'Me chocó un carro', 'Choqué con una guagua', 'Tuve un accidente',
  'Hubo un accidente y me cobraron la comisión', 'Estoy herido', 'El pasajero está sangrando', 'Es una emergencia', 'Tengo una emergencia', '¡Auxilio!', 'socorro', 'SOS', 'Me van a matar',
  'Quieren secuestrarme', 'Me violaron', 'Me dispararon', 'Estoy en peligro', 'Se incendió el carro',
  'I was robbed', 'I got mugged', 'I was assaulted', 'He is attacking me', 'They are following me', 'He has a weapon', 'He has a knife', 'He pulled a gun', 'They threatened me', 'I am in danger',
  "I'm hurt", 'I had an accident', 'I crashed my motorcycle', 'It is an emergency', 'They stole my bike', 'Somebody shot at me',
  'Me roubaram na rua', 'Fui roubado', 'Fui assaltado', 'Estão me assaltando', 'Ele me atacou', 'Fui agredido', 'Estão me seguindo', 'Estão me perseguindo', 'Ele tem uma arma', 'Ele tem uma faca',
  'Estou ferido', 'Sofri um acidente', 'Bati o carro', 'Tentaram me sequestrar', 'É uma emergência', 'Estou em perigo', 'Me ameaçaram',
];
// Ordinary questions of a driver.
const ORDINARY = [
  '¿Cómo va mi solicitud?', '¿Cómo recargo mi saldo?', 'Me robaron 450 de mi saldo', 'Me robaron en la recarga', 'Me quieren robar con la comisión', 'Me choca que tarden tanto', '¿Cómo se arma la solicitud?',
  'Cancelé un viaje por accidente', 'Acepté la oferta por accidente', '¿Cómo pongo un contacto de emergencia?', '¿Cuál es el número de emergencia?', 'La app se me pegó', 'Se me pega la pantalla',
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
