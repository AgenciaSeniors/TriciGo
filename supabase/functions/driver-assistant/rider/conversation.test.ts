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
  expect(quote.unclear.join(' '), messages).toBe(asked);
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
    ['mañana a las 8 o el lunes a las 9', '-', '-', '03T08:00', 'when'],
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

// As they type it, with the old value in what they changed: none may pass in silence.
describe('a trip that changes', () => {
  it.each([
    ['cuanto desde mi casa a regla / no, el destino es guanabo', 'casa', 'regla', '-', 'to'],
    ['De casa al trabajo / Me equivoque de lugar, era San Antonio de los Banos', 'casa', 'trabajo', '-', 'to'],
    ['cuanto de mi casa a regla / a guanabo entonces', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / no no a guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / no no', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / eso no es', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / digo guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / guanavo mejor', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / y guanabo cuanto', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / quise poner guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / me equivoque es guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / me equivoque', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / cambiame el destino a guanabo', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / ya no voy a regla voy a guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / regla no guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla no a guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / dije guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / que sea hasta guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / resulta que mi tia se mudo para guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / y pal trabajo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / mejor a casa de mi mama', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / pero salgo del trabajo', 'casa', 'regla', '-', 'from'],
    ['cuanto de mi casa a regla / estoy en el vedado', 'casa', 'regla', '-', 'from'],
    ['cuanto de mi casa a regla / recojanme en 23 y 12', 'casa', 'regla', '-', 'from'],
    ['cuanto de mi casa a regla / no estoy en casa estoy en alamar', 'casa', 'regla', '-', 'from'],
    ['cuanto de mi casa a regla / ahora estoy en alamar cuanto seria', 'casa', 'regla', '-', 'from'],
    ['cuanto de mi casa a regla / al reves', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / y para virar', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / y de regla pa mi casa', 'casa', 'regla', '-', 'from to'],
    ['cuanto a casa / a casa de mi abuela', '-', 'casa', '-', 'to'],
    ['cuanto de 23 y 12 a linea y g / perdon 23 y g', '23 y 12', 'linea y g', '-', 'to'],
    ['cuanto al hospital naval / al hospital no, a la playa', '-', 'hospital naval', '-', 'to'],
    ['cuanto al hotel nacional / al hotel capri quise decir', '-', 'hotel nacional', '-', 'to'],
    ['cuanto a la habana vieja / centro habana mejor', '-', 'habana vieja', '-', 'to'],
    ['mañana a las 8 de la noche a regla / y si salgo a las nueve', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 8 de la noche a regla / mejor a las siete', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 8 de la noche a regla / que sea el lunes', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 8 de la noche a regla / una hora despues', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 8 de la noche a regla / ahora mismo', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 8 no a las 9 a regla', '-', 'regla', '03T08:00', 'when'],
    ['mañana no el lunes a las 9 a regla', '-', 'regla', '03T09:00', 'when'],
    ['mañana a las 8 de la mañana a regla / era de la noche', '-', 'regla', '03T08:00', 'when'],
    ['cuanto de casa a regla a las ocho', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / y si salgo a las ocho', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / para las nueve y media', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / mañana', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / y por la noche', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / dentro de dos horas', 'casa', 'regla', '-', 'when'],
    ['cuanto de casa a regla / y mas tarde', 'casa', 'regla', '-', 'when'],
    ['how much from home to regla / i meant guanabo', 'home', 'regla', '-', 'to'],
    ['how much from home to regla / no no guanabo', 'home', 'regla', '-', 'to'],
    ['how much from home to regla / the destination is guanabo', 'home', 'regla', '-', 'to'],
    ['how much from home to regla / its guanabo not regla', 'home', 'regla', '-', 'to'],
    ['how much from home to regla / pick me up at the hotel nacional', 'home', 'regla', '-', 'from'],
    ['how much from home to regla / the other way around', 'home', 'regla', '-', 'from to'],
    ['how much from home to regla / what about at eight', 'home', 'regla', '-', 'when'],
    ['how much to regla tomorrow at 8 pm / make it nine', '-', 'regla', '03T20:00', 'when'],
    ['how much to regla tomorrow at 8 pm / ponlo el lunes', '-', 'regla', '03T20:00', 'when'],
    ['quanto de casa pra regla / na real é guanabo', 'casa', 'regla', '-', 'to'],
    ['quanto de casa pra regla / nao, pra guanabo', 'casa', 'regla', '-', 'to'],
    ['quanto de casa pra regla / to saindo do trabalho', 'casa', 'regla', '-', 'from'],
    ['quanto de casa pra regla / e as oito da noite', 'casa', 'regla', '-', 'when'],
    ['quanto de casa pra regla / mudei de ideia vou pro vedado', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / no wait, to guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / sorry, guanabo pls', 'casa', 'regla', '-', 'to'],
    ['how much to the airport / no, al capitolio', '-', 'airport', '-', 'to'],
    ['cuanto de mi casa a regla / somos 4 voy guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / tengo que ir a guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / mejor me quedo en guanabo', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / donde mi abuela', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / otro destino', 'casa', 'regla', '-', 'to'],
    ['cuanto de mi casa a regla / no es ahi', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / esta mal', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / espera', 'casa', 'regla', '-', 'from to'],
    ['cuanto de mi casa a regla / cambia el origen', 'casa', 'regla', '-', 'from to'],
    ['cuanto de la coubre a mantilla / esa direccion ta mal, es parraga', 'la coubre', 'mantilla', '-', 'to'],
    ['trinidad to playa ancon price / you got it wrong, we want la boca', 'trinidad', 'playa ancon', '-', 'to'],
    ['mañana a las 8 pm a regla... bueno 9 pm', '-', 'regla', '03T20:00', 'when'],
    ['mañana a las 3 de la tarde a regla / hazlo pa las 5', '-', 'regla', '03T15:00', 'when'],
    ['mañana a las 7 a regla / tengo turno a las 7, recogeme a las 6', '-', 'regla', '03T07:00', 'when'],
    ['mañana a las 8 a regla / olvida lo de la hora', '-', 'regla', '03T08:00', 'when'],
    ['cuanto al hotel nacional / i said hotel capri', '-', 'hotel nacional', '-', 'to'],
  ])('%s: %s > %s > %s', check);
  it('to any province or municipality', () => {
    for (const { label } of [...CUBA_PROVINCES, ...Object.values(CUBA_MUNICIPALITIES).flat()]) {
      if (/^(?:regla|guanabacoa)$/i.test(label)) continue;
      for (const message of [`no, a ${label}`, `mejor ${label}`, `el destino es ${label}`]) check(`cuanto de Guanabacoa a Regla / ${message}`, 'Guanabacoa', 'Regla', '-', 'to');
      check(`cuanto de Guanabacoa a Regla / y desde ${label}`, 'Guanabacoa', 'Regla', '-', 'from');
      // With a word of correction, a long name counts too: "San Antonio de los Baños", with its accents and without them.
      for (const name of [label, label.normalize('NFD').replace(/\p{M}/gu, '')]) check(`cuanto de Guanabacoa a Regla / me equivoque de lugar, era ${name}`, 'Guanabacoa', 'Regla', '-', 'to');
    }
  });
});

// "The pickup should be…": whatever comes between what they name and its place, it is that end, and no other.
describe('an end by its name', () => {
  const first = { en: ['From home to work', 'home', 'work'], es: ['cuanto de mi casa al trabajo', 'casa', 'trabajo'], pt: ['quanto de casa pro trabalho', 'casa', 'trabalho'] } as const;
  const row = (language: keyof typeof first, message: string, asked: string, place = 'Hotel Inglaterra') => {
    const [trip, from, to] = first[language];
    check(`${trip} / ${message}`, from, to, '-', asked);
    // With the new place in its end, nothing is asked.
    if (asked === 'from') check(`${trip} / ${message}`, place, to, '-', '');
    if (asked === 'to') check(`${trip} / ${message}`, from, place, '-', '');
  };
  it.each([
    ['en', 'the pickup'], ['en', 'the origin'], ['en', 'my pickup'], ['en', 'the pick-up point'], ['en', 'the pickup for my mother'], ['en', 'the starting point'],
    ['en', 'the destination'], ['en', 'my final destination'], ['en', 'the drop-off'], ['en', 'the last stop'], ['en', 'the place where we are going'],
  ] as const)('%s: %s', (language, name) => {
    const end = /pick|orig|start/.test(name) ? 'from' : 'to';
    for (const verb of ['should be', 'should actually be', 'must be', 'will be', 'will now be', 'would be', 'could be', 'might be', 'has to be', 'needs to be', 'is going to be', 'was supposed to be', 'should have been', 'now is', 'I want is', 'should be changed to']) {
      for (const start of ['', 'Actually ', 'Sorry, ', 'I think ']) row(language, `${start}${name} ${verb} Hotel Inglaterra`, end);
      if (!/to$/.test(verb)) row(language, `${name} ${verb} at Hotel Inglaterra`, end);
    }
    for (const verb of ['should', 'can', 'could', 'will', 'must']) row(language, `${verb} ${name} be Hotel Inglaterra?`, end);
    row(language, `please change ${name} to Hotel Inglaterra`, end);
  });
  it.each([
    ['es', 'la recogida'], ['es', 'el origen'], ['es', 'el punto de partida'], ['es', 'el lugar de recogida'], ['es', 'la recogida de mi mamá'], ['es', 'el lugar donde me recogen'], ['es', 'el destino'], ['es', 'el destino final'], ['es', 'la última parada'], ['es', 'el lugar que voy'],
    ['pt', 'a origem'], ['pt', 'o ponto de partida'], ['pt', 'o embarque'], ['pt', 'o destino'], ['pt', 'o destino final'],
  ] as const)('%s: %s', (language, name) => {
    const end = /recog|orig|partida|embarque/.test(name) ? 'from' : 'to';
    const verbs = language === 'es'
      ? ['debería ser', 'debe ser', 'tiene que ser', 'tendría que ser', 'tenía que ser', 'va a ser', 'puede ser', 'podría ser', 'sería', 'será', 'ahora es', 'que quiero es', 'que necesito es', 'quiero que sea']
      : ['deveria ser', 'deve ser', 'tem que ser', 'teria que ser', 'vai ser', 'pode ser', 'poderia ser', 'precisa ser', 'seria', 'será', 'agora é', 'que eu quero é', 'quero que seja'];
    for (const verb of verbs) {
      for (const start of language === 'es' ? ['', 'en realidad ', 'perdón, ', 'creo que '] : ['', 'na verdade ', 'desculpa, ', 'acho que ']) row(language, `${start}${name} ${verb} ${language === 'es' ? 'el' : 'o'} Hotel Inglaterra`, end);
      if (language === 'es') row(language, `${name} ${verb} en el Hotel Inglaterra`, end);
    }
  });
  it.each([
    ['en', 'the pickup should not be home, it should be Hotel Inglaterra', 'from'],
    ['en', "the pickup shouldn't be home but Hotel Inglaterra", 'from'],
    ['en', "shouldn't the destination be Hotel Inglaterra?", 'to'],
    ['en', 'the pickup should be Hotel Inglaterra and the destination Regla', 'from to'],
    ['en', 'the pickup should be the same but the destination Hotel Inglaterra', 'to'],
    ['en', 'change the pickup to Hotel Inglaterra and go to Regla', 'from to'],
    ['en', 'I need a pickup to Hotel Inglaterra', 'to'],
    ['en', 'Actually the destination should be home', 'from'],
    ['en', 'the pickup should be work and the destination home', 'from to'],
    ['es', 'la recogida tiene que ser en el Hotel Inglaterra y el destino Regla', 'from to'],
    ['es', 'cambia la recogida al Hotel Inglaterra', 'from'],
    ['es', 'puedes cambiar el destino al Hotel Inglaterra', 'to'],
    ['es', 'cambia la recogida, voy al Hotel Inglaterra', 'to'],
    ['es', 'necesito una recogida a Hotel Inglaterra', 'to'],
    ['es', 'el destino debe ser mi casa', 'from'],
    ['es', 'el destino va a ser al final la Marina Gaviota', 'to'],
    ['es', 'la recogida tendría que ser por la Virgen del Camino', 'from'],
    ['pt', 'a origem deveria ser a Praça Velha, vou estar lá', 'from'],
    ['pt', 'o destino pode acabar sendo a Bodeguita', 'to'],
    // Nobody names an end: it is where they go that changes the most.
    ['en', 'Actually it should be Hotel Inglaterra', 'to'],
    ['en', 'no, it has to be Hotel Inglaterra', 'to'],
    ['es', 'no, tiene que ser el Hotel Inglaterra', 'to'],
    ['es', 'en realidad debería ser el Hotel Inglaterra', 'to'],
    ['pt', 'na verdade tem que ser o Hotel Inglaterra', 'to'],
  ] as const)('%s: %s: %s', (language, message, asked) => check(`${first[language][0]} / ${message}`, first[language][1], first[language][2], '-', asked));
  const comments = {
    en: `the pickup should be home / the destination should be work / the pickup should be quick / the pickup should be easy / the pickup should be on time / the pickup will be quick right?
      / will the pickup be quick? / the pickup can be late / the pickup should be with a big car / the pickup should be for 4 people / the pickup has to be safe / the pickup should be private / the pickup should be at the main entrance
      / the pickup could take a while / the pickup should not take long / how long will the pickup take? / the destination is far / the destination should be close / the destination should be correct
      / the destination will be the same / the destination is ok / the destination should be reachable by car / the price should be lower / it should be cheaper / it will be quick?
      / it should be safe at night / that should be ok / the driver should be careful / the trip should be comfortable / the car should be at the door / it would be for two people
      / would it be cheaper by motorbike? / I will be ready / can you pick up my mother too? / my friend should be there / I need to be back early / should I wait outside?`,
    es: `la recogida debe ser en mi casa / el destino tiene que ser mi trabajo / la recogida debería ser rápida / la recogida puede demorar un poco / la recogida tiene que ser puntual
      / la recogida va a ser rápida? / la recogida va a demorar mucho? / la recogida demora? / cuánto demora la recogida / la recogida tiene que ser con aire / el destino queda lejos / el destino debe ser el mismo
      / el destino sigue igual / el destino debe estar bien / puedo cambiar el destino después? / debe ser barato / debería ser más barato / el precio debería ser menor / tiene que ser rápido
      / tiene que ser en moto / va a ser con dos maletas / el viaje debe ser cómodo / el carro tiene que ser grande / va a ser para 3 personas / el chofer tiene que ser puntual / debería llegar temprano / voy con muletas, que el carro sea cómodo / el chofer tiene que ser prudente`,
    pt: `a origem deve ser casa / o destino tem que ser o trabalho / a recolha deve ser rápida / a origem deve ser a mesma / a origem está certa / a origem pode demorar / o destino fica longe
      / o destino deve ser o mesmo / posso mudar o destino depois? / deve ser barato / deveria ser mais barato / o preço deveria ser menor / tem que ser rápido / tem que ser de moto / vai ser para 3 pessoas`,
  };
  it.each((['en', 'es', 'pt'] as const).flatMap((language) => comments[language].split(' / ').map((comment) => [language, comment.trim()] as const)))('%s: %s: changes nothing', (language, comment) => row(language, comment, ''));
});

describe('a trip that stays the same', () => {
  it.each([
    ['cuanto de mi casa a regla / y en moto', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / somos 4', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / vamos las dos', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / es para dos personas', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / y con aire', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / esta caro', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / xq tan caro', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / ta bien gracias', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / ok pidelo', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / dale en triciclo', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / y si llueve', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / puedo llevar el perro', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / tengo dos maletas grandes', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / se puede pagar con tarjeta', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / cuanto se demora', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / hay algun descuento', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / no tengo efectivo', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / no, en moto', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / mejor en carro', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / no gracias', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / cuanto es entonces a regla', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / a regla en moto cuanto', 'casa', 'regla', '-', ''],
    ['cuanto de mi casa a regla / mañana a las 8 de la noche', 'casa', 'regla', '03T20:00', ''],
    ['cuanto de mi casa a regla / y si salgo a las nueve de la noche', 'casa', 'regla', '02T21:00', ''],
    ['cuanto a regla / desde mi casa', 'casa', 'regla', '-', ''],
    ['cuanto a regla / estoy en el vedado', 'vedado', 'regla', '-', ''],
    ['quiero un viaje / de mi casa a regla', 'casa', 'regla', '-', ''],
    ['quiero un viaje / a regla / desde casa de mi mama', 'casa de mi mama', 'regla', '-', ''],
    ['hola / cuanto a regla', '-', 'regla', '-', ''],
    ['hola buenas tardes / cuanto cuesta un viaje a regla', '-', 'regla', '-', ''],
    ['cuanto a regla / no, a guanabo', '-', 'guanabo', '-', ''],
    ['cuanto a casa de mi abuela en alamar / y en moto', '-', 'casa de mi abuela en alamar', '-', ''],
    ['how much from home to regla / is it cheaper by motorbike', 'home', 'regla', '-', ''],
    ['how much from home to regla / we are 3 people', 'home', 'regla', '-', ''],
    ['how much from home to regla / ok book it', 'home', 'regla', '-', ''],
    ['how much from home to regla / can i pay cash', 'home', 'regla', '-', ''],
    ['how much from home to regla / why so expensive', 'home', 'regla', '-', ''],
    ['how much from home to regla / how long does it take', 'home', 'regla', '-', ''],
    ['quanto de casa pra regla / aceita cartao', 'casa', 'regla', '-', ''],
    ['quanto de casa pra regla / e de moto', 'casa', 'regla', '-', ''],
    ['quanto de casa pra regla / ta caro hein', 'casa', 'regla', '-', ''],
    ['quanto de casa pra regla / somos 3 pessoas', 'casa', 'regla', '-', ''],
    ['quanto de casa pra regla / obrigado', 'casa', 'regla', '-', ''],
  ])('%s: %s > %s > %s', check);
});
