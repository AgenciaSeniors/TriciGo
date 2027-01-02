// The hour of a quote, in the words of a passenger. Each row: what they wrote, the hours of the model that
// are good, and the ones that are not theirs, where the app has to ask. An hour that can be two is not asked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quoteAction } from './quote.ts';

// Saturday in Cuba, 20:40.
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2027-01-03T00:40:00Z')); });
afterEach(() => { vi.useRealTimers(); });

const TODAY = '2027-01-02';
const TOMORROW = '2027-01-03';
/** Only the hour: the model says no place here. */
const ask = (said: readonly string[], day: string, hour: string) => {
  const { when, unclear } = quoteAction({ cuando: `${day}T${hour}` }, said);
  return { when, unclear: unclear.filter((each) => each === 'when') };
};
function check(said: readonly string[], day: string, good: string, bad: string) {
  const hours = (list: string) => list.split(' ').filter(Boolean);
  for (const hour of hours(good)) expect(ask(said, day, hour), `${hour} is good`).toMatchObject({ when: `${day}T${hour}`, unclear: [] });
  for (const hour of hours(bad)) expect(ask(said, day, hour), `${hour} has to be asked`).toMatchObject({ when: null, unclear: ['when'] });
}

describe('the hour that they wrote', () => {
  it.each([
    ['mañana a las 8 de la noche', '20:00', '05:00 08:00 19:00 20:30'],
    ['mañana a las 8 de la mañana', '08:00', '20:00 05:00'],
    ['mañana a las 5 de la madrugada', '05:00', '17:00 20:00'],
    ['mañana a las 3 de la tarde', '15:00', '03:00 05:00'],
    ['mañana a la una de la tarde', '13:00', '01:00 05:00'],
    ['mañana a las 8 pm', '20:00', '08:00 05:00'],
    ['mañana a las 8 p.m.', '20:00', '08:00'],
    ['mañana 8pm', '20:00', '08:00'],
    ['mañana 20:00', '20:00', '08:00 05:00'],
    ['mañana a las 20h', '20:00', '08:00'],
    ['mañana a las 8:30 pm', '20:30', '08:30 20:00'],
    ['mañana a las 8.30 de la noche', '20:30', '08:30 20:00'],
    ['mañana a las 8 y media de la noche', '20:30', '08:30 20:00'],
    ['mañana a las ocho y cuarto de la noche', '20:15', '20:00 08:15'],
    ['mañana a las nueve menos cuarto de la noche', '20:45', '21:00 21:45 08:45'],
    ['mañana, un cuarto para las nueve de la noche', '20:45', '21:15 08:45'],
    ['mañana a las seis y cuarenta y cinco de la tarde', '18:45', '06:45 18:00'],
    ['mañana a las 12 del día', '12:00', '00:00'],
    ['mañana a las 12 de la noche', '00:00', '12:00'],
    ['mañana al mediodía', '12:00', '00:00 05:00 20:00'],
    ['mañana a medianoche', '00:00', '12:00 05:00'],
    ['mañana por la noche a las 8', '20:00', '08:00 05:00'],
    ['tomorrow at 8 pm', '20:00', '05:00 08:00'],
    ['tomorrow night at 8', '20:00', '08:00'],
    ['tomorrow at 8:30 in the morning', '08:30', '20:30 08:00'],
    ['tomorrow, half past eight in the evening', '20:30', '08:30 19:30'],
    ['tomorrow, quarter to nine pm', '20:45', '21:15 08:45'],
    ['tomorrow at noon', '12:00', '00:00 05:00'],
    ['tomorrow at midnight', '00:00', '12:00'],
    ['amanhã às 8 da noite', '20:00', '05:00 08:00'],
    ['amanhã às 20h30', '20:30', '20:00 08:30'],
    ['amanhã às oito e meia da noite', '20:30', '20:00 08:30'],
    ['amanhã às 5 da madrugada', '05:00', '17:00'],
    ['amanhã à noite às 8', '20:00', '08:00'],
    ['amanhã à uma da tarde', '13:00', '01:00'],
    ['amanhã ao meio-dia', '12:00', '00:00 05:00'],
    ['amanhã à meia-noite', '00:00', '12:00'],
  ])('"%s"', (said, good, bad) => check([said], TOMORROW, good, bad));

  it.each([
    // Which of the two, the model decides. It is still none of the others.
    ['mañana a las 8', '08:00 20:00', '05:00 18:00 08:30'],
    ['mañana a las ocho y media', '08:30 20:30', '08:00 05:00'],
    ['tomorrow at 8', '08:00 20:00', '05:00'],
    ['amanhã às 8', '08:00 20:00', '05:00'],
    // About an hour, before and after: the one that was said, and no other.
    ['mañana sobre las 8 de la noche', '20:00', '05:00 08:00 19:30 20:30'],
    ['mañana a las 8 y pico de la noche', '20:00', '08:00 20:15'],
    ['mañana antes de las 8 de la noche', '20:00', '05:00 19:00 21:00'],
    ['mañana después de las 6 de la tarde', '18:00', '05:00 17:00 21:00'],
    // From one to another: the last one.
    ['mañana de 5 a 8 de la noche', '20:00', '05:00 17:00 18:30'],
    ['tomorrow between 5 and 6 pm', '18:00', '05:00 17:00'],
    // No hour, or only a part of the day.
    ['mañana', '05:00 08:00 20:00', ''],
    ['mañana bien temprano', '05:00 06:30', ''],
    ['amanhã cedo', '05:00 08:30', ''],
    ['mañana por la mañana', '05:00 09:00 11:00', '15:00 20:00'],
    ['mañana por la noche', '20:00 23:00', '05:00 12:00'],
    ['tomorrow evening', '19:00', '05:00'],
    ['amanhã à tarde', '15:00', '05:00 23:00'],
    ['Buenas noches, ¿cuánto cuesta mañana a las 8?', '08:00 20:00', '05:00'],
  ])('"%s" leaves some to the model', (said, good, bad) => check([said], TOMORROW, good, bad));

  it.each([
    ['mañana a las 5 o a las 8 de la noche', '05:00 17:00 20:00'],
    ['mañana a las 8 de la mañana, y vuelvo a las 6 de la tarde', '08:00 18:00'],
    ['mañana a las 8 pm... bueno 9 pm', '20:00 21:00'],
    ['mañana tengo turno a las 10, recógeme a las 9 de la mañana', '09:00 10:00'],
    ['mañana una hora antes de las 8 de la noche', '19:00 20:00'],
    ['tomorrow at 5 am or 8 pm', '05:00 20:00'],
    ['amanhã às 5 da manhã ou às 8 da noite', '05:00 20:00'],
  ])('"%s" are two hours, and nobody knows which', (said, bad) => check([said], TOMORROW, '', bad));

  it.each([
    // Streets, people and how long it takes are not hours.
    ['mañana desde 23 y 12 a las 5 de la tarde', '17:00', '05:00 23:12'],
    ['mañana a las 8 de la noche, a la calle 5 entre 8 y 10', '20:00', '05:00 08:00 09:00'],
    ['mañana a las 8, 23 y 12', '08:00 20:00', '08:23'],
    ['mañana a las 8, 10 de Octubre', '08:00 20:00', '08:10'],
    ['I am at 5th avenue, tomorrow at 9 pm', '21:00', '05:00 17:00'],
    ['at 23 and 12, tomorrow at 9 am', '09:00', '21:00 23:12'],
    ['somos 3 personas, mañana a las 8 de la noche', '20:00', '03:00 05:00'],
    ['vamos las dos mañana por la noche', '20:00', '05:00'],
    ['un viaje para 5 para las 8 de la noche de mañana', '20:00', '05:00'],
    ['mañana, y el viaje dura 2 horas', '05:00 20:00', ''],
    ['tomorrow, I need it at once', '05:00 20:00', ''],
  ])('"%s" has numbers that are something else', (said, good, bad) => check([said], TOMORROW, good, bad));

  it.each([
    ['en dos horas', '22:30 22:40 22:45', '21:00 23:59'],
    ['dentro de una hora y media', '22:10', '20:50 23:00'],
    ['en media hora', '21:10', '22:00 23:00'],
    ['in two hours', '22:40', '21:00'],
    ['in half an hour', '21:10', '23:00'],
    ['in 20 minutes', '21:00', '22:00'],
    ['daqui a duas horas', '22:40', '21:00'],
    ['em meia hora', '21:10', '23:00'],
  ])('"%s" is from now', (said, good, bad) => check([said], TODAY, good, bad));

  it('an hour in words is also one, without a day', () => {
    check(['¿cuánto cuesta ir a Regla a las once?'], TODAY, '23:00', '22:00');
    check(['how much to Regla, half past ten?'], TODAY, '22:30', '23:00');
    expect(quoteAction({}, ['¿cuánto cuesta para las dos niñas?'])).toMatchObject({ when: null, unclear: [] });
  });
  it('the last message that names one decides', () => {
    check(['mañana a las 5 de la mañana', '¿y a las 8 de la noche?'], TOMORROW, '20:00', '05:00');
    check(['mañana a las 8 de la noche a Regla', '¿y a Guanabo?'], TOMORROW, '20:00', '05:00');
    // Another hour, and nobody says which.
    check(['mañana a las 8 de la noche a Regla', '¿y una hora después?'], TOMORROW, '', '20:00 21:00');
    check(['mañana a las 5 de la mañana a Regla', '¿y más tarde?'], TOMORROW, '', '05:00 08:00');
    // Nobody knows when "in two hours" was written, only that it is not later than from now.
    check(['en dos horas a Regla', '¿y a Guanabo?'], TODAY, '21:30 22:40', '23:30');
  });
  it('a long message does not take long', () => {
    const started = performance.now();
    for (const piece of ['a las 8 y ', '8 ', 'en 2 horas y ', 'cuarto para las 9 ', 'de 5 a 8 ', '8:30 ', 'antes de ']) ask([piece.repeat(4000).slice(0, 20_000)], TOMORROW, '05:00');
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
