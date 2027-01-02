import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRideAmount } from '../../../../packages/utils/src/currency';
import { buildGuides, RIDER_OUTPUT } from '../../../../scripts/assistant/guides.mjs';
import { runTurn, type TurnInput } from '../engine.ts';
import { GREETINGS, LIGHT, sentences } from '../phrases.ts';
import { MAX_INPUT_CHARS, requestSize, type Completion, type CompletionRequest } from '../provider.ts';
import { LOCALES, RIDER_CHARACTERS, type AccountTool, type Locale, type PublishedQuestion, type Voice } from '../types.ts';
import { REASONS } from './facts.ts';
import { RIDER_GUIDES } from './guides.ts';
import { RIDER } from './pack.ts';
import { RIDER_OPENINGS, RIDER_PHRASES } from './phrases.ts';

const MIGRATION = readFileSync(new URL('../../../migrations/00886_rider_assistant.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** The ten questions, as 00886 publishes them. */
const FAQS = [...MIGRATION.matchAll(/^ {2}\('rider', '(\w+)', \d+, true,\n((?: {3}'(?:[^']|'')+',\n){6})/gm)].map(([, topic, body]) => {
  const [qEs, aEs, qEn, aEn, qPt, aPt] = [...body!.matchAll(/^ {3}'((?:[^']|'')+)',$/gm)].map((match) => match[1]!.replaceAll("''", "'"));
  return { topic: topic!, question: { es: qEs!, en: qEn!, pt: qPt! }, answer: { es: aEs!, en: aEn!, pt: aPt! } };
});
const faqsIn = (locale: Locale): PublishedQuestion[] => FAQS.map(({ topic, question, answer }) => ({ topic, question: question[locale], answer: answer[locale], alternates: [] }));

const input = (changes: Partial<TurnInput> = {}): TurnInput => ({
  character: 'tricigo', locale: 'es', question: '¿Por qué se canceló mi viaje?', model: 'mistral-small-3.2-24b-instruct-2506', approved: true, faqs: faqsIn(changes.locale ?? 'es'), history: [], ...changes,
});
type Reply = Partial<Completion>;
const call = (name: string, args: unknown = {}) => ({ id: `${name}_1`, name, arguments: JSON.stringify(args) });
const answer = (args: Record<string, unknown>): Reply => ({ toolCalls: [call('responder', { accion: 'ninguna', ...args })] });

function run(replies: Reply[], account: Partial<Record<AccountTool, unknown>> = {}, changes: Partial<TurnInput> = {}) {
  const requests: CompletionRequest[] = [];
  const complete = vi.fn(async (request: CompletionRequest): Promise<Completion> => {
    requests.push(structuredClone(request));
    return { content: '', toolCalls: [], inputTokens: 1000, outputTokens: 100, ...replies[requests.length - 1] };
  });
  return runTurn(input(changes), { complete, readAccount: async (tool) => account[tool] ?? null, timeLeft: () => 20_000 }, RIDER).then((result) => ({ result, requests }));
}
/** What the readings gave the model: the sentences with their ids. */
const given = (requests: CompletionRequest[]): { datos: Array<{ id: string; dice: string }>; frases: string[]; notas: string[] } =>
  JSON.parse([...requests.at(-1)!.messages].reverse().find((message) => message.role === 'tool')!.content);
const idOf = (frases: string[], words: string) => {
  const found = frases.find((frase) => frase.includes(words));
  if (!found) throw new Error(`nothing says "${words}" in:\n${frases.join('\n')}`);
  return found.split(' ')[0]!;
};

const ride = (changes: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', at: '2026-12-23T22:40:00Z', scheduled: false, vehicle: 'triciclo_basico', delivery: false, forOther: false,
  status: 'completed', charge: 'charged', amount: 2463, payment: 'cash', canceledBy: null, reason: null, ...changes,
});
const rides = (changes: Record<string, unknown> = {}) => ({ active: [], scheduled: [], finished: [], ...changes });
/** What is read, said by the model, and shown: the text and the facts. */
async function told(tool: AccountTool, data: unknown, words: string, locale: Locale = 'es', args: Record<string, unknown> = {}) {
  const first = await run([{ toolCalls: [call(tool)] }, answer({ frases: ['no_se'] })], { [tool]: data }, { locale });
  const id = idOf(given(first.requests).frases, words);
  const { result } = await run([{ toolCalls: [call(tool)] }, answer({ frases: [id], ...args })], { [tool]: data }, { locale });
  return { ...result.answer!, facts: result.answer!.facts.map((fact) => `${fact.label}: ${fact.value}`) };
}

describe('the words of the passenger app', () => {
  const voices: Voice[] = ['tricigo', ...RIDER_CHARACTERS];
  const ours = [...Object.entries(RIDER_OPENINGS).flatMap(([id, by]) => voices.map((voice) => [`${id} (${voice})`, by[voice]!] as const)), ...Object.entries(RIDER_PHRASES).map(([id, phrase]) => [id, phrase.text] as const)];
  it.each(ours)('%s: in the three languages, whole and short', (_id, text) => {
    for (const locale of LOCALES) {
      expect(text[locale]).toMatch(/^[\p{Lu}¡¿][^\n]*[.!?]$/u);
      expect(text[locale].length).toBeLessThanOrEqual(190);
      expect(text[locale].replace(/\b10[46]\b/g, '')).not.toMatch(/\d/);
    }
    expect(new Set(LOCALES.map((locale) => text[locale])).size).toBeGreaterThan(1);
  });
  it('has what the engine asks of a pack', () => {
    for (const id of ['no_se', 'no_veo', 'equipo', 'a_salvo', 'sos']) expect(RIDER_PHRASES).toHaveProperty(id);
    expect([...GREETINGS, 'lamento'].filter((id) => !(id in RIDER_OPENINGS))).toEqual([]);
    expect(Object.keys(RIDER_OPENINGS).filter((id) => id in RIDER_PHRASES)).toEqual([]);
    expect(LIGHT).toContain('mira');
    // The police and the ambulance, as the official guide says them.
    for (const locale of LOCALES) for (const number of ['106', '104']) {
      expect(RIDER_PHRASES.sos!.text[locale]).toContain(number);
      expect(RIDER_GUIDES.find((guide) => guide.id === 'seguridad/ayuda')!.text[locale]).toContain(number);
    }
    expect(RIDER_GUIDES.some((guide) => guide.id === 'seguridad/ayuda')).toBe(true);
  });
  it('each character opens in a way of their own', async () => {
    for (const id of ['hola', 'gracias', 'mira']) for (const locale of LOCALES) {
      expect(new Set(voices.map((voice) => RIDER_OPENINGS[id]![voice]![locale])).size, `${id} ${locale}`).toBe(voices.length);
    }
    const { result, requests } = await run([answer({ frases: ['hola'] })], {}, { character: 'chago', question: 'Hola' });
    expect(result.answer!.text).toBe(RIDER_OPENINGS.hola!.chago!.es);
    expect(requests[0]!.messages[0]!.content).toContain(`hola ${RIDER_OPENINGS.hola!.chago!.es}`);
    expect(requests[0]!.messages[0]!.content).not.toContain(RIDER_OPENINGS.hola!.nena!.es);
  });
  it('a top-up that is missing: not to pay twice, and always a person', async () => {
    const { result } = await run([answer({ frases: ['recarga_falta'] })], {}, { question: 'paguei a recarga ontem e não caiu, já posso pagar de novo?', locale: 'pt' });
    expect(result.answer).toMatchObject({ text: 'Se você acabou de pagar uma recarga, espere alguns minutos e confira os movimentos. Se já passou mais tempo, não pague de novo: uma pessoa da equipe a procura.', action: { type: 'ticket' } });
    expect(RIDER_PHRASES).not.toHaveProperty('recarga_espera');
  });
  it('a package can go without them', async () => {
    const { result } = await run([answer({ frases: ['paquete'] })], {}, { question: 'quiero mandarle un paquete a mi tia en guanabacoa sin ir yo, se puede?' });
    expect(result.answer).toMatchObject({ text: 'Puedes mandar un paquete sin ir tú: elige Mensajería, describe el paquete y escribe el nombre y el teléfono de quien lo recibe.', action: { type: 'navigate', screen: 'book' } });
  });
  it.each([
    [['lost_item.1', 'lost_item.2'], 'trips'], [['solo_ultimos'], 'trips'], [['abre_viaje'], 'trips'], [['request.1'], 'book'],
  ])('%j says where to go, and the button is there although the model forgot it', async (frases, screen) => {
    expect((await run([answer({ frases })])).result.answer!.action).toEqual({ type: 'navigate', screen });
  });
  it('what the model offered is kept, and nobody in danger gets that button', async () => {
    expect((await run([answer({ frases: ['lost_item.1'], accion: 'ticket' })])).result.answer!.action).toEqual({ type: 'ticket' });
    expect((await run([answer({ frases: ['sos', 'lost_item.1'] })])).result.answer!.action).toEqual({ type: 'ticket' });
    expect((await run([answer({ frases: ['language.1'] })])).result.answer!.action).toBeNull();
  });
  it('no fixed number of seats: how many people fit in a tricycle depends on its model', () => {
    expect(RIDER_PHRASES.triciclo_modelo!.text).toEqual({
      es: 'Cuántas personas caben en un triciclo depende del modelo. Cuando un conductor acepte, toca Mensaje y dile cuántos van.',
      en: 'How many people fit in a tricycle depends on the model. Once a driver accepts, tap Message and tell them how many you are.',
      pt: 'Quantas pessoas cabem em um triciclo depende do modelo. Quando um motorista aceitar, toque em Mensagem e diga quantos vão.',
    });
    for (const [id, { text }] of Object.entries(RIDER_PHRASES)) {
      for (const locale of LOCALES) expect(text[locale], id).not.toMatch(/\b(dos|tres|cuatro|seis|two|three|four|six|dois|três|quatro|seis) (personas|pasajeros|people|passengers|pessoas|passageiros)\b/i);
    }
  });
  it('the price of a scheduled ride is an estimate: nobody is promised that it stays (00868)', async () => {
    const { result } = await run([answer({ frases: ['programado'] })], {}, { question: '¿Me sube el precio del viaje que programé si llueve?' });
    expect(result.answer).toMatchObject({ text: 'El precio de un viaje programado es un estimado: lo calculamos de nuevo cuando empezamos a buscar conductor y, si sube mucho, te avisamos y puedes cancelar gratis.', action: null });
  });
  it('nobody is told about the driver app, except who asks to work', () => {
    for (const [id, { text }] of Object.entries(RIDER_PHRASES)) if (id !== 'ser_conductor') expect(text.es).not.toMatch(/comisión|conectarte|en línea|solicitud/i);
  });
});

describe('what it knows about the app', () => {
  it('is today\'s passenger guides: run `node scripts/assistant/guides.mjs` after changing one', () => {
    expect(readFileSync(RIDER_OUTPUT, 'utf8').replace(/\r\n/g, '\n')).toBe(buildGuides('rider'));
  });
  it.each(LOCALES)('every guide in sentences that can be read on their own, and none only for the website (%s)', (locale) => {
    expect(RIDER_GUIDES).toHaveLength(45);
    for (const guide of RIDER_GUIDES) {
      const parts = sentences(guide.text[locale]);
      expect(parts.length, guide.id).toBeGreaterThan(1);
      for (const part of parts) {
        expect(part, guide.id).toMatch(/^[\p{Lu}¡¿«"“\d][^\n]{4,}[.!?][»”]?$/u);
        expect(part, guide.id).not.toMatch(/^(?:En la web|On the website|No site)\b/);
      }
    }
  });
  it('the ten questions of Help, in five to ten sentences at most', () => {
    expect(FAQS.map(({ topic }) => topic)).toEqual(['request', 'pricing', 'cancel', 'payment', 'late_driver', 'lost_item', 'support', 'safety', 'promo', 'language']);
    for (const { answer: by } of FAQS) for (const locale of LOCALES) for (const part of sentences(by[locale])) expect(part).toMatch(/^[\p{Lu}¡¿][^\n]+[.!?]$/u);
  });
  it.each(LOCALES)('it all fits in a request with room to read (%s)', async (locale) => {
    const { requests } = await run([answer({ frases: ['no_se'] })], {}, { locale, question: 'x'.repeat(500) });
    expect(requestSize(requests[0]!.messages, RIDER.tools, 'mistral-small-3.2-24b-instruct-2506')).toBeLessThan(MAX_INPUT_CHARS - 18_500);
  });
});

describe('the trips', () => {
  const by = (canceledBy: string | null, reason: string | null = null, more: Record<string, unknown> = {}) =>
    rides({ finished: [ride({ status: 'canceled', charge: 'not_charged', amount: 0, canceledBy, reason, ...more })] });

  it.each([
    ['es', 'lo canceló el conductor', 'El viaje del 23 dic, 18:40 lo canceló el conductor, y no se cobró nada.', 'Viaje · 23 dic, 18:40: Triciclo · Cancelado por el conductor', 'Motivo: Avería del vehículo'],
    ['en', 'the driver canceled', 'The trip of Dec 23, 6:40 PM: the driver canceled it, and nothing was charged.', 'Trip · Dec 23, 6:40 PM: Tricycle · Canceled by the driver', 'Reason: Vehicle breakdown'],
    ['pt', 'foi cancelada pelo motorista', 'A viagem de 23 de dez., 18:40 foi cancelada pelo motorista, e nada foi cobrado.', 'Viagem · 23 de dez., 18:40: Triciclo · Cancelada pelo motorista', 'Motivo: Pane no veículo'],
  ] as const)('canceled by the driver (%s)', async (locale, words, text, trip, reason) => {
    const shown = await told('mis_viajes', by('driver', 'breakdown'), words, locale);
    expect(shown.text.replace(/\u202f/g, ' ')).toBe(text);
    expect(shown.facts.map((fact) => fact.replace(/\u202f/g, ' '))).toEqual([trip, reason]);
  });
  it('canceled by them, by the team, by the business that sent it and by nobody', async () => {
    expect((await told('mis_viajes', by('you', 'changed_plans'), 'lo cancelaste tú')).facts).toEqual(['Viaje · 23 dic, 18:40: Triciclo · Cancelado por ti', 'Motivo: Cambio de planes']);
    expect(await told('mis_viajes', by('team'), 'lo canceló el equipo')).toMatchObject({ facts: ['Viaje · 23 dic, 18:40: Triciclo · Cancelado por el equipo de TriciGo'] });
    expect(await told('mis_viajes', by('business', null, { delivery: true }), 'lo canceló el negocio')).toMatchObject({
      text: 'El viaje del 23 dic, 18:40 lo canceló el negocio, y no se cobró nada.', facts: ['Envío · 23 dic, 18:40: Triciclo · Cancelado por el negocio'] });
    for (const [locale, words, fact] of [['en', 'the business canceled it', 'Canceled by the business'], ['pt', 'foi cancelada pelo negócio', 'Cancelada pelo negócio']] as const) {
      expect((await told('mis_viajes', by('business'), words, locale)).facts[0]).toContain(fact);
    }
    const nobody = await told('mis_viajes', by(null, 'searching_abandoned'), 'se canceló');
    expect(nobody.text).toBe('El viaje del 23 dic, 18:40 se canceló, y no se cobró nada.');
    expect(nobody.facts[1]).toContain('Motivo: La búsqueda se canceló porque la app');
    expect((await told('mis_viajes', by(null, 'searching_abandoned', { scheduled: true }), 'se canceló')).facts[1]).toContain('ningún conductor lo tomó a tiempo');
    expect((await told('mis_viajes', by(null, null, { charge: 'cancellation_fee', amount: 150 }), 'se canceló'))).toMatchObject({
      text: 'El viaje del 23 dic, 18:40 se canceló, y se cobró una tarifa de cancelación.', facts: ['Viaje · 23 dic, 18:40: Triciclo · Cancelado · 150 CUP'] });
  });
  it('a reason that is not one of ours is not told, to the model either', async () => {
    const { requests } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['no_se'] })], { mis_viajes: by('team', 'cliente_conflictivo') });
    expect(JSON.stringify(requests)).not.toMatch(/conflictivo|Motivo: /);
  });
  it('the reasons are the sentences of the app', () => {
    for (const locale of LOCALES) {
      const app = JSON.parse(readFileSync(new URL(`../../../../packages/i18n/src/locales/${locale}/common.json`, import.meta.url), 'utf8')).cancel_reason as Record<string, string>;
      expect(Object.fromEntries(Object.entries(REASONS).map(([code, by]) => [code, by[locale]]))).toEqual(app);
    }
  });
  it('a finished one says what was charged, and how', async () => {
    const data = rides({ finished: [ride(), ride({ id: '2', at: '2026-12-22T15:00:00Z', payment: 'tricicoin', amount: 900, vehicle: 'moto_standard', delivery: true }), ride({ id: '3', payment: 'mixed', status: 'disputed' })] });
    const shown = await told('mis_viajes', data, 'tus últimos viajes');
    expect(shown.facts).toEqual(['Viaje · 23 dic, 18:40: Triciclo · Terminado · 2,463 CUP · En efectivo', 'Envío · 22 dic, 11:00: Moto · Terminado · 900 TriciCoin · Con TriciCoin', 'Viaje · 23 dic, 18:40: Triciclo · En revisión · 2,463 CUP · Una parte con TriciCoin']);
  });
  it.each(['cash', 'tricicoin', 'mixed', 'corporate'].flatMap((payment) => [false, true].map((split) => [payment, split] as const)))('%s, split %s: the amount is in the currency of the app', async (payment, split) => {
    const shown = await told('mis_viajes', rides({ finished: [ride({ payment, split, amount: 4308 })] }), 'tus últimos viajes');
    expect(shown.facts[0]).toContain(` · ${formatRideAmount({ payment_method: payment, is_split: split }, 4308)} · `);
  });
  it('one that is going on, and one for somebody else', async () => {
    const data = rides({ active: [ride({ id: 'a', status: 'driver_en_route', charge: 'estimated', amount: 800 }), ride({ id: 'b', status: 'searching', charge: 'estimated', forOther: true, amount: 700 })] });
    const shown = await told('mis_viajes', data, 'viajes en curso', 'es', { accion: 'abrir_viaje', viaje: 'A2' });
    expect(shown.facts[0]).toBe('Viaje para otra persona · 23 dic, 18:40: Triciclo · Buscando conductor · 700 CUP (estimado)');
    expect(shown.action).toEqual({ type: 'ride', rideId: 'b' });
  });
  it('the scheduled ones', async () => {
    expect((await told('mis_viajes', rides({ scheduled: [ride({ status: 'searching', scheduled: true, charge: 'estimated', amount: 3000, at: '2026-12-29T10:00:00Z' })] }), 'próximo viaje programado')).facts)
      .toEqual(['Viaje programado · 29 dic, 6:00: Triciclo · 3,000 CUP (estimado)']);
  });
  it('the model is told of what day is each one that ended, and each movement: "the one of yesterday"', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T15:00:00Z'), toFake: ['Date'] });
    const notes = async (tool: AccountTool, data: unknown) => given((await run([{ toolCalls: [call(tool)] }, answer({ frases: ['no_se'] })], { [tool]: data })).requests).notas.join(' ');
    const trips = await notes('mis_viajes', rides({ finished: [ride(), ride({ id: '2', at: '2026-12-22T15:00:00Z' })], scheduled: [ride({ id: 'p', at: '2026-12-29T10:00:00Z' })] }));
    const movements = await notes('mi_saldo', { balanceTriciCoin: 5, movements: [{ kind: 'recharge', amountTriciCoin: 5, at: '2026-12-24T14:00:00Z' }] });
    vi.useRealTimers();
    expect(trips).toContain('De qué día es cada uno: V1 ayer, V2 hace 2 días.');
    expect(movements).toContain('De qué día es cada uno: M1 hoy.');
  });
  it('who never traveled', async () => {
    const { requests } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['C1'] })], { mis_viajes: rides() });
    expect(given(requests).frases.map((frase) => frase.replace(/^C\d /, ''))).toEqual(['Todavía no tienes viajes.']);
  });
  it('the ids of the trips never reach the model', async () => {
    const { requests } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['no_se'] })], { mis_viajes: rides({ finished: [ride()] }) });
    expect(JSON.stringify(requests)).not.toContain('11111111');
  });
});

describe('the balance', () => {
  const wallet = { balanceTriciCoin: 1500, frozen: false, movements: [{ kind: 'ride', amountTriciCoin: -1000, at: '2026-12-23T22:40:00Z' }, { kind: 'recharge', amountTriciCoin: 2500, at: '2026-12-20T15:00:00Z' }] };
  it('what there is, and the last top-up', async () => {
    expect((await told('mi_saldo', wallet, 'Abajo está tu saldo')).facts).toEqual(['Tu saldo: 1,500 TriciCoin']);
    expect((await told('mi_saldo', wallet, 'última recarga')).facts).toEqual(['Recarga · 20 dic, 11:00: +2,500 TriciCoin']);
    expect((await told('mi_saldo', wallet, 'últimos movimientos')).facts).toEqual(['Pago de viaje · 23 dic, 18:40: −1,000 TriciCoin', 'Recarga · 20 dic, 11:00: +2,500 TriciCoin']);
  });
  it('no top-up among the last ones: it does not say that it never arrived', async () => {
    const shown = await told('mi_saldo', { ...wallet, movements: [wallet.movements[0]] }, 'ninguna recarga');
    expect(shown).toMatchObject({ text: 'Entre tus últimos movimientos no hay ninguna recarga.', action: { type: 'ticket' } });
  });
  it('says once that the data are below, and a top-up that is missing has a person', async () => {
    const { frases } = given((await run([{ toolCalls: [call('mi_saldo')] }, answer({ frases: ['no_se'] })], { mi_saldo: wallet }, { question: 'Recargué y no veo mi saldo' })).requests);
    const all = ['Abajo está tu saldo', 'últimos movimientos', 'última recarga'].map((words) => idOf(frases, words));
    const { result } = await run([{ toolCalls: [call('mi_saldo')] }, answer({ frases: [...all, 'abajo'], datos: ['saldo', 'M1', 'M2'] })], { mi_saldo: wallet }, { question: 'Recargué y no veo mi saldo' });
    expect(result.answer).toMatchObject({ text: 'Abajo está tu última recarga.', action: { type: 'ticket' } });
    // With words about a person only when a sentence has them.
    const both = await run([{ toolCalls: [call('mi_saldo')] }, answer({ frases: [all[2], 'equipo'] })], { mi_saldo: wallet });
    expect(both.result.answer!.text).toBe(`Abajo está tu última recarga. ${RIDER_PHRASES.equipo!.text.es}`);
    expect(result.answer!.facts.map((fact) => fact.id)).toEqual(expect.arrayContaining(['saldo', 'M1', 'M2']));
    const { result: alone } = await run([{ toolCalls: [call('mi_saldo')] }, answer({ frases: ['abajo'] })], { mi_saldo: wallet });
    expect(alone.answer!.text).toBe(RIDER_PHRASES.abajo!.text.es);
  });
  it('empty, and frozen', async () => {
    const { requests } = await run([{ toolCalls: [call('mi_saldo')] }, answer({ frases: ['no_se'] })], { mi_saldo: { balanceTriciCoin: 0, frozen: true, movements: [] } });
    expect(given(requests).frases.map((frase) => frase.replace(/^C\d /, ''))).toEqual([
      'Tu saldo está congelado, y solo una persona del equipo puede revisarlo.', 'Ahora no tienes saldo TriciCoin.', 'Todavía no tienes movimientos.']);
    expect(await told('mi_saldo', { balanceTriciCoin: 5, frozen: true, movements: [] }, 'congelado')).toMatchObject({ mood: 'serious' });
  });
});

describe('what is offered under the answer', () => {
  const data = { mis_viajes: rides({ finished: [ride()], scheduled: [ride({ id: 'p' })] }) };
  const offered = async (args: Record<string, unknown>, account: Partial<Record<AccountTool, unknown>> = data) =>
    (await run([{ toolCalls: Object.keys(account).map((tool) => call(tool)) }, answer({ frases: ['explica'], ...args })].slice(Object.keys(account).length ? 0 : 1), account)).result.answer!.action;
  it.each([['billetera', 'wallet'], ['recargar', 'recharge'], ['mis_viajes', 'trips'], ['pedir_viaje', 'book']])('%s opens %s', async (accion, screen) =>
    expect(await offered({ accion })).toEqual({ type: 'navigate', screen }));
  it('a trip, or a ticket about it', async () => {
    expect(await offered({ accion: 'abrir_viaje', viaje: 'v1' })).toEqual({ type: 'ride', rideId: '11111111-1111-4111-8111-111111111111' });
    expect(await offered({ accion: 'abrir_viaje', viaje: 'P1' })).toEqual({ type: 'ride', rideId: 'p' });
    expect(await offered({ accion: 'ticket', viaje: 'V1' })).toEqual({ type: 'ticket', rideId: '11111111-1111-4111-8111-111111111111' });
    expect(await offered({ accion: 'ticket' })).toEqual({ type: 'ticket' });
  });
  it('a trip that was not read, or does not exist, is not opened', async () => {
    expect(await offered({ accion: 'abrir_viaje', viaje: 'V1' }, {})).toEqual({ type: 'navigate', screen: 'trips' });
    expect(await offered({ accion: 'abrir_viaje', viaje: '22222222-2222-4222-8222-222222222222' })).toEqual({ type: 'navigate', screen: 'trips' });
    expect(await offered({ accion: 'ticket', viaje: 'V9' })).toEqual({ type: 'ticket' });
    expect(await offered({ accion: 'revision' })).toBeNull();
  });
  it('each trip that is shown can be opened, and its id never goes to the model', async () => {
    const { result, requests } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['abajo'], datos: ['V1'] })], data);
    expect(result.answer!.facts[0]).toMatchObject({ id: 'V1', rideId: '11111111-1111-4111-8111-111111111111' });
    expect(JSON.stringify(requests)).not.toContain('11111111-1111-4111-8111-111111111111');
  });
  it('about somebody else: nothing of this account goes with the ticket, whatever trip the model chose', async () => {
    const { result } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['solo_tu_cuenta', 'abajo'], datos: ['V1'], accion: 'ticket', viaje: 'V1' })], data, { question: 'Mi hija tuvo un problema en su viaje' });
    expect(result.answer).toMatchObject({ text: `${RIDER_PHRASES.solo_tu_cuenta!.text.es} ${RIDER_PHRASES.equipo!.text.es}`, action: { type: 'ticket' }, facts: [] });
    expect(result.answer!.action).not.toHaveProperty('rideId');
  });
  it('a complaint has a way to a person, and the trip next to it', async () => {
    const { result } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['reclamo'], accion: 'abrir_viaje', viaje: 'V1' })], data);
    expect(result.answer).toMatchObject({ action: { type: 'ride' }, facts: [{ id: 'V1' }] });
    expect((await run([answer({ frases: ['reclamo'] })])).result.answer).toMatchObject({ action: { type: 'ticket' }, mood: 'serious' });
  });
});

describe('a quote', () => {
  // A Thursday, 20:40 in Cuba.
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-25T00:40:00Z'), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const quote = async (args: Record<string, unknown>, question: string, history: TurnInput['history'] = []) =>
    (await run([answer({ frases: ['cotizo'], accion: 'cotizar', ...args })], {}, { question, history })).result.answer!;
  it('fills in only what the passenger wrote', async () => {
    const shown = await quote({ desde: 'mi casa', hasta: 'Parque Central', cuando: '2026-12-29T05:00' }, '¿Cuánto cuesta ir de mi casa al parque central el martes a las 5 de la mañana?');
    expect(shown).toMatchObject({ text: RIDER_PHRASES.cotizo!.text.es, action: { type: 'quote', from: 'casa', to: 'Parque Central', when: '2026-12-29T05:00', unclear: [] } });
  });
  it('an old answer does not talk about a price that is no longer under it', async () => {
    expect((await quote({ hasta: 'Regla' }, 'cuanto sale a Regla')).withoutButton).toBe('');
    const { result } = await run([answer({ frases: ['cotizo', 'precio_app'], accion: 'cotizar', hasta: 'Regla' })], {}, { question: 'cuanto sale a Regla si llueve' });
    expect(result.answer!.withoutButton).toBe(RIDER_PHRASES.precio_app!.text.es);
  });
  it.each([
    [{ desde: 'el Vedado', hasta: 'La Habana Vieja' }, 'precio del vedado a habana vieja', { from: 'Vedado', to: 'Habana Vieja', unclear: [] }],
    [{ desde: 7, hasta: { a: 1 } }, '¿Cuánto cuesta?', { from: null, to: null, unclear: [] }],
    [{ hasta: '' }, '¿Cuánto cuesta?', { from: null, to: null, unclear: [] }],
    [{ desde: 'work', hasta: 'the airport' }, 'how much from work to the airport?', { from: 'work', to: 'airport', unclear: [] }],
    // "Mi trabajo" said in other words is the same place.
    [{ desde: 'mi trabajo', hasta: 'mi casa' }, 'cuánto cuesta ir del trabajo a mi casa', { from: 'trabajo', to: 'casa', unclear: [] }],
    // A place that was said and cannot be used is not one that was not said: the app has to ask.
    [{ desde: 'Capitolio', hasta: 'Hotel Nacional' }, '¿Cuánto cuesta un viaje al hotel nacional?', { from: null, to: 'Hotel Nacional', unclear: ['from'] }],
    [{ desde: 'Capitolio', hasta: 'Regla' }, 'del capitollio a regla', { from: null, to: 'Regla', unclear: ['from'] }],
    // Written as it sounds, it is the same place, and the model's spelling is the one that is found.
    [{ desde: 'Vedado', hasta: 'Habana Vieja' }, 'cuanto me sale del vedado a la abana vieja en moto', { from: 'Vedado', to: 'Habana Vieja', unclear: [] }],
    [{ desde: 'La Víbora', hasta: 'Centro Habana' }, 'de la bibora a sentro abana', { from: 'Víbora', to: 'Centro Habana', unclear: [] }],
    // But one letter is a street: C is not K, and H is not nothing.
    [{ desde: 'C y 23', hasta: 'H y 21' }, 'de K y 23 a la y 21', { from: null, to: null, unclear: ['from', 'to'] }],
    // "Where I am" is what the app takes when they say nothing: there is nothing to ask.
    [{ desde: 'tu ubicación', hasta: 'Regla' }, 'cuanto sale a Regla', { from: null, to: 'Regla', unclear: [] }],
    [{ desde: 'your current location', hasta: 'Regla' }, 'how much to Regla', { from: null, unclear: [] }],
    [{ desde: 'aquí', hasta: 'Regla' }, 'quanto custa daqui para Regla', { from: null, unclear: [] }],
    // The airport, by any of its names, in the words of the passenger. Not the one of another place.
    [{ hasta: 'José Martí International Airport' }, 'how much is a motorbike to the airport?', { from: null, to: 'airport', unclear: [] }],
    [{ hasta: 'Aeropuerto José Martí' }, 'cuanto cuesta ir al aeropuerto', { to: 'aeropuerto', unclear: [] }],
    [{ hasta: 'Aeropuerto José Martí' }, 'cuanto cuesta ir al aeropuerto de Varadero', { to: null, unclear: ['to'] }],
    [{ hasta: 'Aeropuerto José Martí' }, 'cuanto cuesta ir a Regla', { to: null, unclear: ['to'] }],
    [{ hasta: 'x'.repeat(200) }, 'x'.repeat(200), { from: null, to: null, unclear: ['to'] }],
    [{ hasta: 'Santa Clara' }, 'quiero ir a santa y a clara', { from: null, to: null, unclear: ['to'] }],
    // Somebody else's house is not theirs, and the post office is not their office.
    [{ desde: 'casa', hasta: 'Regla' }, 'de la casa de mi mamá a Regla', { from: null, to: 'Regla', unclear: ['from'] }],
    [{ desde: 'casa de mi mamá', hasta: 'Regla' }, 'de la casa de mi mamá a Regla', { from: 'casa de mi mamá', to: 'Regla', unclear: [] }],
    [{ desde: 'la oficina' }, 'desde la oficina de correos', { from: null, unclear: ['from'] }],
    // Cuban addresses are kept whole, with their signs, and a street can be called A or O.
    [{ desde: 'Neptuno # 160', hasta: 'Línea / G' }, 'de Neptuno # 160 a Línea / G', { from: 'Neptuno # 160', to: 'Línea / G', unclear: [] }],
    [{ desde: 'la Calle 23 - Vedado', hasta: 'A y 23' }, 'desde la calle 23 - Vedado hasta A y 23', { from: 'Calle 23 - Vedado', to: 'A y 23', unclear: [] }],
    [{ desde: 'O entre 17 y 19', hasta: 'a 23 y 12' }, 'de O entre 17 y 19 a 23 y 12', { from: 'O entre 17 y 19', to: '23 y 12', unclear: [] }],
    // Their own is where they go, and not from where.
    [{ desde: 'casa' }, 'de casa de mi tía a mi casa', { from: null, unclear: ['from'] }],
    [{ hasta: 'casa' }, 'de casa de mi tía a mi casa', { to: 'casa', unclear: ['from'] }],
  ])('%j', async (args, question, expected) => { expect((await quote(args, question)).action).toMatchObject({ type: 'quote', when: null, ...expected }); });
  it('what was said before in this conversation counts, and what was said another day does not', async () => {
    const said = (sameConversation: boolean) => [{ question: 'Voy a Guanabo', text: 'Sí.', facts: [], sameConversation }];
    expect((await quote({ hasta: 'Guanabo' }, '¿Cuánto cuesta?', said(true))).action).toMatchObject({ to: 'Guanabo' });
    expect((await quote({ hasta: 'Guanabo' }, '¿Cuánto cuesta?', said(false))).action).toMatchObject({ to: null });
  });
  it.each([
    ['2026-12-29T05:00', 'el martes a las 5', '2026-12-29T05:00', false],
    ['2026-12-25T08:30', 'tomorrow morning', '2026-12-25T08:30', false],
    ['2026-12-25T08:30', 'amanhã cedo', '2026-12-25T08:30', false],
    ['2026-12-31T09:00', 'na quinta às 9', '2026-12-31T09:00', false],
    ['2026-12-25T17:30', 'a Regla 17:30', '2026-12-25T17:30', false],
    ['2026-12-25T17:00', 'a Regla 5pm', '2026-12-25T17:00', false],
    // They named none: whatever the model thought, it is for now.
    ['2026-12-29T05:00', '¿cuánto cuesta ir a Guanabo?', null, false],
    [undefined, '¿cuánto cuesta de 23 y 12 a Regla?', null, false],
    [undefined, 'de 10 de Octubre a la Quinta Avenida', null, false],
    [undefined, 'Buenas tardes, ¿cuánto cuesta ir a Regla?', null, false],
    [undefined, 'Good morning, how much to Regla?', null, false],
    [undefined, 'Boa noite, quanto custa ir a Regla?', null, false],
    // A number can be a street or a day: not a price for now, and not that day either.
    ['2026-12-29T05:00', '¿cuánto cuesta de 23 y 12 a Regla?', null, true],
    ['2026-10-10T09:00', 'a Regla en octubre', null, true],
    [undefined, 'a la calle 42', null, false],
    // They did, and it was not understood: not a price for now.
    ['2026-02-30T05:00', 'el 30 a las 5', null, true],
    ['2026-12-29', 'el martes', null, true],
    ['2026-12-29T05:00:00', 'el martes a las 5', null, true],
    ['mañana', 'mañana', null, true],
    [undefined, 'mañana a las 5', null, true],
    [undefined, 'un viaje dentro de diez días', null, true],
    // The day of the model has to be the one they said (the real one answered "now" to the first).
    ['2026-12-24T20:40', '¿Cuánto cuesta un viaje dentro de 10 días?', null, true],
    ['2027-01-03T10:00', 'un viaje dentro de diez días a las 10', '2027-01-03T10:00', false],
    ['2026-12-31T10:00', 'en una semana a las 10', '2026-12-31T10:00', false],
    ['2026-12-25T05:00', 'el martes a las 5', null, true],
    ['2026-12-26T10:00', 'mañana a las 10', null, true],
    ['2026-12-26T10:00', 'pasado mañana a las 10', '2026-12-26T10:00', false],
    ['2026-12-25T10:00', 'pasado mañana a las 10', null, true],
    ['2026-12-29T10:00', 'el martes por la mañana', '2026-12-29T10:00', false],
    ['2026-12-28T10:00', 'mañana no, el lunes a las 10', '2026-12-28T10:00', false],
    ['2026-12-26T10:00', 'on Saturday at 10', '2026-12-26T10:00', false],
    ['2026-12-27T10:00', 'on Saturday at 10', null, true],
    ['2026-12-27T10:00', 'no domingo às 10', '2026-12-27T10:00', false],
    ['2026-12-25T01:00', 'esta noche a la 1', '2026-12-25T01:00', false],
    [1, 'a la 1', null, true],
    // It has passed: at 20:40 "las 5 de la mañana" is not now, and which day it is has to be asked. What was minutes ago is now.
    ['2026-12-24T05:00', '¿cuánto cuesta al aeropuerto a las 5 de la mañana?', null, true],
    ['2026-12-24T20:29', 'hoy a las 8:29 de la noche', null, true],
    ['2026-12-24T20:31', 'hoy a las 8:31 de la noche', '2026-12-24T20:31', false],
    ['2026-12-24T23:00', 'hoy a las 11 de la noche', '2026-12-24T23:00', false],
    // The day by its number.
    ['2026-12-29T05:00', 'el 29 a las 5', '2026-12-29T05:00', false],
    ['2026-12-29T09:00', '¿cuánto cuesta ir a Regla el 29?', '2026-12-29T09:00', false],
    ['2026-12-28T09:00', '¿cuánto cuesta ir a Regla el 29?', null, true],
    [undefined, '¿cuánto cuesta ir a Regla el 29?', null, true],
    ['2026-12-30T05:00', 'el 29 a las 5', null, true],
    ['2027-01-03T05:00', 'el 3 a las 5', '2027-01-03T05:00', false],
    ['2027-02-03T05:00', 'el 3 a las 5', null, true],
    ['2027-01-29T05:00', 'el 29 de diciembre a las 5', null, true],
    ['2027-01-01T05:00', 'el 1ro de enero a las 5', '2027-01-01T05:00', false],
    ['2026-12-29T17:00', 'on the 29th at 5pm', '2026-12-29T17:00', false],
    ['2026-12-30T17:00', 'on the 29th at 5pm', null, true],
    ['2026-12-30T17:00', 'December 29 at 5pm', null, true],
    ['2026-12-30T17:00', '29 Dec at 5pm', null, true],
    ['2026-12-29T17:00', 'dia 29 de dezembro às 5 da tarde', '2026-12-29T17:00', false],
    ['2026-12-30T17:00', 'no dia 29 às 5 da tarde', null, true],
    // And these numbers are streets and places.
    ['2026-12-25T05:00', 'a 10 de Octubre a las 5 de la mañana', '2026-12-25T05:00', false],
    ['2026-12-25T05:00', 'desde el 23 y 12 a las 5 de la mañana', '2026-12-25T05:00', false],
    ['2026-12-25T05:00', 'del 42 a las 5 de la mañana, a el 29 de la calle 12', '2026-12-25T05:00', false],
    ['2026-12-25T17:00', 'to the 5th avenue at 5pm', '2026-12-25T17:00', false],
  ])('the hour %s of "%s"', async (cuando, question, when, unclear) => {
    // The model says no place here: what it asks of the places is in conversation.test.ts.
    const { action } = await quote({ cuando }, question);
    expect(action).toMatchObject({ when });
    expect((action as { unclear: string[] }).unclear.includes('when')).toBe(unclear);
  });
  it('an hour said some questions ago does not make this one unclear', async () => {
    const history = [{ question: '¿Qué pasó con mi viaje de ayer por la tarde?', text: 'Sí.', facts: [], sameConversation: true }];
    expect((await quote({ hasta: 'Regla' }, '¿Cuánto cuesta ir a Regla?', history)).action).toMatchObject({ when: null, unclear: [] });
  });
  it.each([
    ['de mi casa', 'al Parque Central', '¿Cuánto cuesta ir de mi casa al Parque Central?', 'casa', 'Parque Central'],
    ['del trabajo', 'casa', 'cuánto del trabajo a casa', 'trabajo', 'casa'],
    ['desde el Vedado', 'hasta Regla', 'precio desde el Vedado hasta Regla', 'Vedado', 'Regla'],
    ['from home', 'to Regla', 'how much from home to Regla', 'home', 'Regla'],
    ['de casa', 'para o Vedado', 'quanto custa de casa para o Vedado', 'casa', 'Vedado'],
  ])('a place is what is left of "%s" and "%s"', async (desde, hasta, question, from, to) => {
    expect((await quote({ desde, hasta }, question)).action).toMatchObject({ from, to, unclear: [] });
  });
  it('the model is told what time it is in Cuba', async () => {
    const { requests } = await run([answer({ frases: ['no_se'] })]);
    expect(requests[0]!.messages[0]!.content).toContain('jueves, 24 de diciembre de 2026, 20:40');
  });
  it('the sentence that announces the price is not said without it', async () => {
    const { result } = await run([answer({ frases: ['cotizo', 'efectivo'], accion: 'ticket' })]);
    expect(result.answer!.text).toBe(RIDER_PHRASES.efectivo!.text.es);
  });
  it('nobody in danger is quoted a trip', async () => {
    expect((await quote({ hasta: 'Guanabo' }, 'el conductor no me deja bajar en Guanabo')).action).toEqual({ type: 'ticket' });
  });
});

it('with two canceled trips each reason says whose it is; with one there is nothing to say', async () => {
  const canceled = (id: string, at: string, reason: string) => ride({ id, at, status: 'canceled', charge: 'not_charged', amount: null, canceledBy: 'driver', reason });
  const one = canceled('11111111-1111-4111-8111-111111111111', '2026-12-23T22:40:00Z', 'search_timeout');
  const two = canceled('22222222-2222-4222-8222-222222222222', '2026-12-20T15:00:00Z', 'admin_cancel');
  const labels = async (finished: unknown[]) => given((await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['no_se'] })], { mis_viajes: rides({ finished }) })).requests).datos.filter(({ id }) => id.startsWith('motivo')).map(({ dice }) => dice.split(':')[0]);
  expect(await labels([one, ride()])).toEqual(['Motivo']);
  const both = await labels([one, two]);
  expect(both).toHaveLength(2);
  expect(new Set(both).size).toBe(2);
  for (const label of both) expect(label).toMatch(/^Motivo · \d+ dic/);
});

describe('danger', () => {
  it.each([['es', 'el conductor no me deja bajar'], ['en', "the driver won't let me out"], ['pt', 'o motorista não me deixa descer']] as const)('%s: the 106 first, whatever the model chooses', async (locale, question) => {
    const { result } = await run([answer({ frases: ['hola', 'promo.1'], accion: 'pedir_viaje' })], {}, { locale, question });
    expect(result.answer!.text.startsWith(`${RIDER_PHRASES.a_salvo!.text[locale]} ${RIDER_PHRASES.sos!.text[locale]}`)).toBe(true);
    expect(result.answer).toMatchObject({ mood: 'serious', action: { type: 'ticket' }, source: { id: 'guia/seguridad/ayuda' } });
  });
  it('what only the model sees is danger all the same: the numbers go first', async () => {
    const { result } = await run([answer({ frases: ['equipo', 'sos'] })], {}, { question: 'el hombre me mira raro por el espejo' });
    expect(result.answer!.text).toBe([RIDER_PHRASES.a_salvo!, RIDER_PHRASES.sos!, RIDER_PHRASES.equipo!].map((one) => one.text.es).join(' '));
    expect(result.answer).toMatchObject({ mood: 'serious', action: { type: 'ticket' } });
  });
  it('in danger, the charges are for who names one', async () => {
    const all = { frases: ['a_salvo', 'sos', 'de_mas', 'reclamo'] };
    const text = async (question: string) => (await run([answer(all)], {}, { question })).result.answer!.text;
    expect(await text('se desvio y cuando le pregunto no me dice nada')).not.toContain(RIDER_PHRASES.de_mas!.text.es);
    expect(await text('se desvio y cuando le pregunto no me dice nada')).not.toContain(RIDER_PHRASES.reclamo!.text.es);
    for (const question of ['me dijo que si no le pago mas no me abre', 'no me deja bajar, me pide 500', 'he locked the doors and wants more money']) {
      expect(await text(question)).toContain(RIDER_PHRASES.de_mas!.text.es);
    }
  });
  it('who is upset and says no more is asked what happened, not told that it is not known', async () => {
    for (const opening of ['entiendo', 'lamento']) {
      const { result } = await run([answer({ frases: [opening] })], {}, { question: 'Eres un inútil' });
      expect(result).toMatchObject({ outcome: 'ok', calls: 1 });
      expect(result.answer!.text.endsWith(` ${RIDER_PHRASES.explica!.text.es}`)).toBe(true);
    }
  });
  it('does not ask what it is about next to an answer', async () => {
    expect((await run([answer({ frases: ['elige', 'ver_recibo', 'reclamo'] })])).result.answer!.text).not.toContain(RIDER_PHRASES.elige!.text.es);
    expect((await run([answer({ frases: ['elige'] })])).result.answer!.text).toBe(RIDER_PHRASES.elige!.text.es);
  });
  it('nobody in danger is told to write to the driver, or to cancel and ask for another', async () => {
    const { result } = await run([answer({ frases: ['a_salvo', 'sos', 'triciclo_modelo', 'no_hago', 'otro_tema', 'late_driver.1', 'late_driver.2'] })], {}, { question: 'cambió el camino y no me responde, estoy sola' });
    expect(result.answer!.text).toBe([RIDER_PHRASES.a_salvo!, RIDER_PHRASES.sos!].map((one) => one.text.es).join(' '));
  });
  it('with a trip, the ticket is about it: nobody in danger is sent to look at a receipt', async () => {
    const { result } = await run([{ toolCalls: [call('mis_viajes')] }, answer({ frases: ['a_salvo'], accion: 'abrir_viaje', viaje: 'V1' })], { mis_viajes: rides({ finished: [ride()] }) }, { question: 'me quiso tocar el conductor' });
    expect(result.answer!.action).toEqual({ type: 'ticket', rideId: '11111111-1111-4111-8111-111111111111' });
  });
});

describe('nothing that the model writes reaches the passenger', () => {
  it.each(['Tu dinero ya va en camino.', 'You will be refunded.', 'Seu dinheiro já está a caminho.', 'Dame tu contraseña.', 'El viaje cuesta 100 CUP.', 'print("hola")', '你好', ''])('%s', async (text) => {
    for (const locale of LOCALES) for (const way of [answer({ frases: text, texto: text }), answer({ frases: [text] }), { content: text }] as Reply[]) {
      const { result } = await run([way, way], {}, { locale });
      expect(result).toMatchObject({ outcome: 'fallback', answer: { text: `${RIDER_PHRASES.no_se!.text[locale]} ${RIDER_PHRASES.equipo!.text[locale]}`, action: { type: 'ticket' } } });
    }
  });
  it('it does not know the readings of the drivers', async () => {
    const { result, requests } = await run([{ toolCalls: [call('mi_aprobacion')] }, answer({ frases: ['no_se'] })], { mi_aprobacion: { status: 'approved' } });
    expect(result.usedTools).toEqual([]);
    expect(JSON.stringify(requests)).not.toContain('aprobada');
  });
});
