// A quote in more than one message: what is said later takes the place of what was said before, and what nobody
// changed stays. When it cannot be known, the app asks. Each row: the messages, from where, to where and when the
// model says ("-": nothing), and what the app has to ask for ('': nothing).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUBA_MUNICIPALITIES, CUBA_PROVINCES } from '../../../../packages/utils/src/cuba-geo';
import { quoteAction } from './quote.ts';

// Saturday the 2nd in Cuba, 20:40: in London it is already Sunday. Tomorrow is the 3rd.
beforeEach(() => { vi.useFakeTimers({ now: new Date('2027-01-03T00:40:00Z'), toFake: ['Date'] }); });
afterEach(() => { vi.useRealTimers(); });

const given = (value: string): string | undefined => (value === '-' ? undefined : /^\d\dT/.test(value) ? `2027-01-${value}` : value);
function check(messages: string, from: string, to: string, when: string, asked: string) {
  const quote = quoteAction({ desde: given(from), hasta: given(to), cuando: given(when) }, messages.split(' / '));
  expect(quote.unclear.join(' ')).toBe(asked);
  const ends = { from, to, when };
  for (const end of ['from', 'to', 'when'] as const) expect(quote[end] === null, `${end} is empty`).toBe(ends[end] === '-' || asked.split(' ').includes(end));
}

describe('the day and the hour', () => {
  it.each([
    ['el lunes a las 8 pm / no, el martes / a las 9', '-', '-', '05T21:00', ''],
    ['el lunes a las 8 pm / no, el martes / a las 9', '-', '-', '04T21:00', 'when'],
    ['in two hours / make it three hours', '-', '-', '02T22:40', 'when'],
    ['in two hours / make it three hours', '-', '-', '02T23:40', ''],
    ['hoje às 23h / melhor amanhã às 9', '-', '-', '02T23:00', 'when'],
    ['tomorrow at 8 pm / actually Monday at 8 pm', '-', '-', '03T20:00', 'when'],
    ['tomorrow at 8 pm / actually Monday at 8 pm', '-', '-', '04T20:00', ''],
    ['mañana a las 8 de la noche / mejor el lunes', '-', '-', '04T20:00', ''],
    ['mañana a las 8 de la noche / mejor el lunes', '-', '-', '03T20:00', 'when'],
    ['mañana a las 8 de la noche / mejor el lunes', '-', '-', '04T09:00', 'when'],
    ['amanhã às 8 da noite / na verdade, segunda às 20h', '-', '-', '03T20:00', 'when'],
    ['amanhã às 8 da noite / na verdade, segunda às 20h', '-', '-', '04T20:00', ''],
    ['amanhã às 8 da noite / melhor na segunda', '-', '-', '03T20:00', 'when'],
    ['el lunes a las 8 pm / a las 9', '-', '-', '04T21:00', ''],
    ['el lunes a las 8 pm / a las 9', '-', '-', '03T21:00', 'when'],
    ['el lunes a las 8 pm / a las 9', '-', '-', '04T20:00', 'when'],
    ['el lunes a las 8 pm / a las 9', '-', '-', '04T09:00', 'when'],
    ['el lunes a las 8 pm / mejor 9', '-', '-', '04T20:00', 'when'],
    ['mañana a las 8 am / mejor hoy a las 11 pm', '-', '-', '02T23:00', ''],
    ['mañana a las 8 am / mejor hoy a las 11 pm', '-', '-', '03T23:00', 'when'],
    ['tomorrow at 9 am / the day after tomorrow', '-', '-', '04T09:00', ''],
    ['tomorrow at 9 am / the day after tomorrow', '-', '-', '03T09:00', 'when'],
    ['mañana a las 9 am / pasado mañana', '-', '-', '04T09:00', ''],
    ['mañana a las 9 am / pasado mañana', '-', '-', '03T09:00', 'when'],
    ['amanhã às 9 da manhã / depois de amanhã', '-', '-', '03T09:00', 'when'],
    ['amanhã às 9 da manhã / depois de amanhã', '-', '-', '04T09:00', ''],
    ['mañana a las 8 pm / mejor la semana que viene', '-', '-', '03T20:00', 'when'],
    ['tomorrow at 8 pm / maybe next week', '-', '-', '03T20:00', 'when'],
    ['mañana a las 8 pm / mejor el 10', '-', '-', '10T20:00', ''],
    ['mañana a las 8 pm / mejor el 10', '-', '-', '03T20:00', 'when'],
    ['mañana a las 8 pm / en dos horas', '-', '-', '02T22:40', ''],
    ['mañana a las 8 pm / en dos horas', '-', '-', '03T20:00', 'when'],
    ['mañana a las 8 / de la noche', '-', '-', '03T20:00', ''],
    ['mañana a las 8 / de la noche', '-', '-', '03T08:00', 'when'],
    ['mañana a las 8 / de la noche', '-', '-', '03T21:00', 'when'],
    ['mañana por la noche / a las 8', '-', '-', '03T08:00', 'when'],
    ['mañana por la noche / a las 8', '-', '-', '03T20:00', ''],
    ['mañana a las 5 de la mañana / mejor por la noche', '-', '-', '03T05:00', 'when'],
    ['mañana a las 11 de la mañana / mejor a la 1', '-', '-', '03T13:00', ''],
    ['tomorrow at 8 / in the evening', '-', '-', '03T08:00', 'when'],
    ['amanhã às 8 / da noite', '-', '-', '03T08:00', 'when'],
    ['amanhã às 8 / da noite', '-', '-', '03T20:00', ''],
  ])('%s: %s > %s > %s', check);
  it('just after midnight, today is the day of Cuba', () => {
    vi.setSystemTime(new Date('2027-01-03T04:10:00Z'));
    check('hoy a las 8 de la noche', '-', '-', '03T20:00', '');
    check('hoy a las 8 de la noche', '-', '-', '04T20:00', 'when');
    check('mañana a las 8 de la noche', '-', '-', '04T20:00', '');
    check('tonight at 8', '-', '-', '03T20:00', '');
    check('hoje às 8 da noite', '-', '-', '04T20:00', 'when');
    vi.setSystemTime(new Date('2027-01-03T03:50:00Z'));
    check('hoy a las 11:55 de la noche', '-', '-', '02T23:55', '');
    check('hoy a las 11:55 de la noche', '-', '-', '03T23:55', 'when');
  });
});

describe('the places', () => {
  it.each([
    ['el lunes a las 8 pm a Regla / ¿y a Guanabo? / ¿y el martes?', '-', 'Guanabo', '05T20:00', ''],
    ['el lunes a las 8 pm a Regla / ¿y a Guanabo? / ¿y el martes?', '-', 'Regla', '05T20:00', 'to'],
    ['el lunes a las 8 pm a Regla / ¿y a Guanabo? / ¿y el martes?', '-', 'Guanabo', '04T20:00', 'when'],
    ['¿Cuánto de mi casa a Regla? / ¿y de ahí a Guanabo?', 'casa', 'Guanabo', '-', 'from'],
    ['¿Cuánto de mi casa a Regla? / ¿y para volver a casa?', 'Regla', 'casa', '-', ''],
    ['¿Cuánto a Regla? / ¿cuánto me van a cobrar?', '-', 'Regla', '-', ''],
    ['How much from home to Regla? / instead to Guanabo, tomorrow at 9 am', 'home', 'Guanabo', '03T09:00', ''],
    ['Quanto custa de casa para Regla amanhã às 8 da noite? / e para Guanabo na terça?', 'casa', 'Guanabo', '03T20:00', 'when'],
    ['Quanto custa de casa para Regla amanhã às 8 da noite? / e para Guanabo na terça?', 'casa', 'Guanabo', '05T20:00', ''],
    ['mañana a las 8 pm a Regla / ¿y ahora?', '-', 'Regla', '03T20:00', 'when'],
    ['mañana a las 8 pm a Regla / ¿y ahora?', '-', 'Regla', '-', ''],
    ['tomorrow at 8 pm to Regla / and now?', '-', 'Regla', '-', ''],
    ['mañana a las 8 pm a Regla / ¿y a Guanabo?', '-', 'Guanabo', '-', 'when'],
    ['¿cuánto cuesta mañana a las 8 pm a Regla? / ¿y en moto?', '-', 'Regla', '03T20:00', ''],
    ['¿cuánto cuesta mañana a las 8 pm a Regla? / ¿y en moto?', '-', 'Regla', '-', 'when'],
    ['en dos horas a Regla / ¿y a Guanabo?', '-', 'Guanabo', '02T22:30', ''],
    ['en dos horas a Regla / mejor mañana', '-', 'Regla', '03T09:00', 'when'],
    ['¿Cuánto cuesta ir a Regla? / ¿y a Guanabo?', '-', 'Regla', '-', 'to'],
    ['¿Cuánto cuesta ir a Regla? / ¿y a Guanabo?', '-', 'Guanabo', '-', ''],
    ['¿Cuánto cuesta ir a Regla? / mejor Guanabo', '-', 'Regla', '-', 'to'],
    ['¿Cuánto cuesta ir a Regla? / mejor Guanabo', '-', 'Guanabo', '-', ''],
    ['¿Cuánto cuesta ir a Regla? / ¿y Guanabo?', '-', 'Regla', '-', 'to'],
    ['How much to Regla? / and to Guanabo?', '-', 'Regla', '-', 'to'],
    ['How much to Regla? / and to Guanabo?', '-', 'Guanabo', '-', ''],
    ['How much to Regla? / sorry, I meant Guanabo', '-', 'Regla', '-', 'to'],
    ['Quanto custa para Regla? / e para Guanabo?', '-', 'Regla', '-', 'to'],
    ['Quanto custa para Regla? / e para Guanabo?', '-', 'Guanabo', '-', ''],
    ['Quanto custa para Regla? / melhor Guanabo', '-', 'Regla', '-', 'to'],
    ['¿Cuánto de mi casa a Regla? / ¿y a Guanabo?', 'casa', 'Guanabo', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y a Guanabo?', '-', 'Guanabo', '-', 'from'],
    ['¿Cuánto de mi casa a Regla? / ¿y desde el trabajo?', 'casa', 'Regla', '-', 'from'],
    ['¿Cuánto de mi casa a Regla? / ¿y desde el trabajo?', 'trabajo', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y desde aquí?', 'casa', 'Regla', '-', 'from'],
    ['¿Cuánto de mi casa a Regla? / ¿y desde aquí?', '-', 'Regla', '-', ''],
    ['How much from home to Regla? / and from work?', 'home', 'Regla', '-', 'from'],
    ['How much from home to Regla? / and from work?', 'work', 'Regla', '-', ''],
    ['How much from home to Regla? / and from here?', '-', 'Regla', '-', ''],
    ['Quanto custa de casa para Regla? / e do trabalho?', 'casa', 'Regla', '-', 'from'],
    ['Quanto custa de casa para Regla? / e do trabalho?', 'trabalho', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y de Regla a mi casa?', 'casa', 'Regla', '-', 'from to'],
    ['¿Cuánto de mi casa a Regla? / ¿y de Regla a mi casa?', 'Regla', 'casa', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y de regreso?', 'casa', 'Regla', '-', 'from to'],
    ['¿Cuánto de mi casa a Regla? / ¿y de regreso?', 'Regla', 'casa', '-', ''],
    ['How much from home to Regla? / and the way back?', 'home', 'Regla', '-', 'from to'],
    ['¿Cuánto de mi casa a Regla? / ¿y en moto?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y para 4 personas?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y para dos?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y si llueve?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y mañana a las 8 de la noche?', 'casa', 'Regla', '03T20:00', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y para mañana a las 8 de la noche?', 'casa', 'Regla', '03T20:00', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y para el lunes a las 9?', 'casa', 'Regla', '04T09:00', ''],
    ['¿Cuánto de mi casa a Regla? / ¿a cuánto sale en triciclo?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ok gracias, y quiero pagar en efectivo', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / quiero ir a las 9 de la noche', 'casa', 'Regla', '02T21:00', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y a pie?', 'casa', 'Regla', '-', ''],
    ['How much from home to Regla? / and by motorbike?', 'home', 'Regla', '-', ''],
    ['How much from home to Regla? / and for 4 people?', 'home', 'Regla', '-', ''],
    ['How much from home to Regla? / how much is a motorbike?', 'home', 'Regla', '-', ''],
    ['How much from home to Regla? / and tomorrow at 8 pm?', 'home', 'Regla', '03T20:00', ''],
    ['How much from home to Regla? / I want to pay cash', 'home', 'Regla', '-', ''],
    ['Quanto custa de casa para Regla? / e de moto?', 'casa', 'Regla', '-', ''],
    ['Quanto custa de casa para Regla? / e para 4 pessoas?', 'casa', 'Regla', '-', ''],
    ['Quanto custa de casa para Regla? / e amanhã às 8 da noite?', 'casa', 'Regla', '03T20:00', ''],
    ['Quanto custa de casa para Regla? / e a moto?', 'casa', 'Regla', '-', ''],
    ['Quanto custa de casa para Regla? / e se chover?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto a Regla? / no, a Alamar', '-', 'Regla', '-', 'to'],
    ['¿Cuánto de 23 y 12 a Regla? / ¿y a 42 y 5?', '23 y 12', 'Regla', '-', 'to'],
    ['¿Cuánto de 23 y 12 a Regla? / ¿y a 42 y 5?', '23 y 12', '42 y 5', '-', ''],
    ['¿Cuánto al aeropuerto? / ¿y desde mi casa?', 'casa', 'Aeropuerto José Martí', '-', ''],
    ['¿Cuánto al aeropuerto? / ¿y al Capitolio?', '-', 'Aeropuerto José Martí', '-', 'to'],
    ['¿Cuánto a Regla? / ¿y con parada en Guanabo?', '-', 'Regla', '-', ''],
    ['Quiero ir a Regla / desde mi casa', 'casa', 'Regla', '-', ''],
    ['Quiero ir a Regla / desde mi casa', '-', 'Regla', '-', 'from'],
    ['¿Cuánto a Regla? / ¿y de regreso?', '-', 'Regla', '-', 'to'],
    ['¿Cuánto a Regla? / ¿y de regreso?', 'Regla', '-', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y de regreso? / ¿y mañana a las 8 de la noche?', 'Regla', 'casa', '03T20:00', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y de regreso? / ¿y a Guanabo?', 'casa', 'Guanabo', '-', 'from'],
    ['Quanto custa de casa para Regla? / e a volta?', 'casa', 'Regla', '-', 'from to'],
    ['Quanto custa de casa para Regla? / e a volta?', 'Regla', 'casa', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿cuánto dura?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / ¿y por qué tan caro?', 'casa', 'Regla', '-', ''],
    ['¿Cuánto de mi casa a Regla? / mejor en carro', 'casa', 'Regla', '-', ''],
    ['How much from home to Regla? / actually by car', 'home', 'Regla', '-', ''],
    ['How much from home to Regla? / and is it cheaper now?', 'home', 'Regla', '-', ''],
    ['mañana a las 8 pm a Regla / ¿y si somos 3?', '-', 'Regla', '03T20:00', ''],
    ['mañana a las 8 pm a Regla / ¿y para 3?', '-', 'Regla', '03T20:00', 'when'],
    ['mañana a las 8 pm a Regla / somos tres personas', '-', 'Regla', '03T20:00', ''],
    ['tomorrow at 8 pm to Regla / there are 3 of us', '-', 'Regla', '03T20:00', ''],
    ['amanhã às 8 da noite para Regla / somos 3 pessoas', '-', 'Regla', '03T20:00', ''],
    ['¿Cuánto de Línea y 12 a Regla? / ¿y desde 23 y 12?', 'Línea y 12', 'Regla', '-', 'from'],
    ['¿Cuánto de Línea y 12 a Regla? / ¿y desde 23 y 12?', '23 y 12', 'Regla', '-', ''],
    ['¿Cuánto cuesta ir a la Habana Vieja? / ¿y a Centro Habana a las 9 de la noche?', '-', 'Centro Habana', '02T21:00', ''],
    ['¿Cuánto cuesta ir a la Habana Vieja? / ¿y a Centro Habana a las 9 de la noche?', '-', 'Habana Vieja', '02T21:00', 'to'],
    ['¿Cuánto cuesta ir a Regla? / Guanabo', '-', 'Regla', '-', 'to'],
    ['¿Cuánto cuesta ir a Regla? / ok, muchas gracias', '-', 'Regla', '-', ''],
    ['Necesito ir a comer a Regla / ¿cuánto cuesta?', '-', 'Regla', '-', ''],
  ])('%s: %s > %s > %s', check);
});

describe('in one message', () => {
  it.each([
    ['today at 11 pm', '-', '-', '04T23:00', 'when'],
    ['today at 11 pm', '-', '-', '02T23:00', ''],
    ['hoy a las 11 de la noche', '-', '-', '03T23:00', 'when'],
    ['hoje às 11 da noite', '-', '-', '03T23:00', 'when'],
    ['hoje à noite às 11', '-', '-', '02T23:00', ''],
    ['hoje à noite às 11', '-', '-', '03T23:00', 'when'],
    ['esta noche a las 11', '-', '-', '03T23:00', 'when'],
    ['esta noche a la 1', '-', '-', '03T01:00', ''],
    ['esta noche a la 1', '-', '-', '04T01:00', 'when'],
    ['hoy a las 12 de la noche', '-', '-', '03T00:00', ''],
    ['tonight at midnight', '-', '-', '03T00:00', ''],
    ['tonight at 11', '-', '-', '03T23:00', 'when'],
    ['tonight at 11', '-', '-', '02T23:00', ''],
    ['esta tarde a las 5', '-', '-', '03T17:00', 'when'],
    ['a las 11 de la noche', '-', '-', '02T23:00', ''],
    ['a las 11 de la noche', '-', '-', '03T23:00', 'when'],
    ['a las 8 de la mañana', '-', '-', '03T08:00', ''],
    ['mañana a las 8 pm, no, mejor el lunes', '-', '-', '03T20:00', 'when'],
    ['mañana a las 8 pm, no, mejor el lunes', '-', '-', '04T20:00', ''],
    ['tomorrow at 8 pm, sorry, Monday', '-', '-', '03T20:00', 'when'],
    ['mañana no, el lunes a las 10', '-', '-', '04T10:00', ''],
    ['mañana no, el lunes a las 10', '-', '-', '03T10:00', 'when'],
    ['mañana a las 8 o el lunes a las 9', '-', '-', '03T08:00', ''],
    ['a Regla no, a Guanabo', '-', 'Regla', '-', 'to'],
    ['a Regla no, a Guanabo', '-', 'Guanabo', '-', ''],
    ['de mi casa a Regla', 'Regla', 'casa', '-', 'from to'],
    ['¿Cuánto de mi casa a Calle 5 No. 160?', 'casa', 'Calle 5 No. 160', '-', ''],
    ['¿Cuánto cuesta ir de mi casa al Parque Central pasando por Regla?', 'casa', 'Parque Central', '-', ''],
    ['quiero ir al aeropuerto, a la Terminal 3', '-', 'aeropuerto', '-', ''],
    ['voy a casa de mi mamá en Guanabo', '-', 'Guanabo', '-', ''],
    ['¿Cuánto sale un viaje de ida y vuelta de casa a Regla?', 'casa', 'Regla', '-', ''],
    ['¿Cuál es el precio del triciclo a Regla?', '-', 'Regla', '-', ''],
    ['precio de la carrera a Regla', '-', 'Regla', '-', ''],
    ['¿cuánto cuesta el servicio de mensajería a Regla?', '-', 'Regla', '-', ''],
    ['cuanto sale de aqui a Regla', '-', 'Regla', '-', ''],
    ['cuanto sale de aqui a Regla', 'casa', 'Regla', '-', 'from'],
    ['desde donde estoy hasta Regla', '-', 'Regla', '-', ''],
    ['quiero ir de compras a Regla', '-', 'Regla', '-', ''],
    ['¿cuánto cuesta un viaje de 5 km a Regla?', '-', 'Regla', '-', ''],
    ['the price of a ride to Regla', '-', 'Regla', '-', ''],
    ['I want to go to Regla, what does it cost for two people?', '-', 'Regla', '-', ''],
    ['how much is it to get to the airport from Regla', 'Regla', 'airport', '-', ''],
    ['llévame a Regla desde casa', 'casa', 'Regla', '-', ''],
    ['¿Cuánto del Vedado a Habana Vieja en moto?', 'Vedado', 'Habana Vieja', '-', ''],
    ['preço de um triciclo para Regla', '-', 'Regla', '-', ''],
    ['quanto custa ir daqui a Regla', '-', 'Regla', '-', ''],
    ['quero ir de casa até a praia', 'casa', 'praia', '-', ''],
    ['un viaje de la calle 23 a la calle 42, mañana a las 8 pm', 'calle 23', 'calle 42', '03T20:00', ''],
  ])('%s: %s > %s > %s', check);
});

describe('the name of a place is not a day', () => {
  it.each([
    ['a Santo Domingo', '-', 'Santo Domingo', '-', ''],
    ['a Santo Domingo el domingo', '-', 'Santo Domingo', '-', 'when'],
    ['a Santo Domingo el domingo a las 10', '-', 'Santo Domingo', '03T10:00', ''],
    ['a Santo Domingo el lunes a las 10', '-', 'Santo Domingo', '04T10:00', ''],
    ['a Santo Domingo el lunes a las 10', '-', 'Santo Domingo', '03T10:00', 'when'],
    ['el lunes a las 8 pm a Regla / ¿y a Santo Domingo?', '-', 'Santo Domingo', '04T20:00', ''],
    ['how much from Santo Domingo to Regla?', 'Santo Domingo', 'Regla', '-', ''],
    ['how much from Santo Domingo to Regla?', 'Regla', 'Santo Domingo', '-', 'from to'],
    ['quanto custa para Santo Domingo?', '-', 'Santo Domingo', '-', ''],
    ['a Primero de Enero', '-', 'Primero de Enero', '-', ''],
    ['a Primero de Enero mañana a las 10', '-', 'Primero de Enero', '03T10:00', ''],
    ['10 de Octubre a las 5', '-', '10 de Octubre', '03T05:00', ''],
    ['a Diez de Octubre a las 5', '-', 'Diez de Octubre', '03T17:00', ''],
    ['de Diez de Octubre a Regla', 'Regla', 'Diez de Octubre', '-', 'from to'],
    ['a Regla el 10 de octubre a las 5', '-', 'Regla', '03T05:00', 'when'],
    ['de 26 de Julio a Regla mañana', '26 de Julio', 'Regla', '-', 'when'],
    ['de 26 de Julio a Regla mañana a las 9', '26 de Julio', 'Regla', '03T09:00', ''],
  ])('%s: %s > %s > %s', check);
  it('none of the provinces and municipalities is', () => {
    const names = [...CUBA_PROVINCES, ...Object.values(CUBA_MUNICIPALITIES).flat()].map(({ label }) => label);
    expect(names.length).toBeGreaterThan(180);
    for (const name of names) {
      check(`¿Cuánto cuesta ir a ${name}?`, '-', name, '-', '');
      check(`¿Cuánto cuesta de ${name} a Regla el lunes a las 8 de la noche?`, name, 'Regla', '04T20:00', '');
    }
  });
});
