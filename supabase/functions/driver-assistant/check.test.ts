import { describe, expect, it } from 'vitest';
import { clean, explain, MAX_TEXT, refuse, type ReadData } from './check.ts';
import { GUIDES } from './guides.ts';
import { LOCALES, type Locale } from './types.ts';

const rule = (text: string, locale: Locale = 'es', read: ReadData = {}) => refuse(clean(text), locale, read)?.rule ?? null;

describe('what a driver never reads', () => {
  const cases: Array<[string, Locale, string]> = [
    // a figure, even a true one: the figures are drawn by the app
    ['Tu saldo es de 12 TriciCoin.', 'es', 'number'],
    ['Te faltan cuatro TriciCoin.', 'es', 'number'],
    ['La comisión es del quince por ciento.', 'es', 'number'],
    ['Cuesta la mitad que antes.', 'es', 'number'],
    ['Tienes doscientos en la cuenta.', 'es', 'number'],
    ['Son ٣ viajes.', 'es', 'number'],
    ['Queda ½ saldo.', 'es', 'number'],
    ['You are short by four TriciCoin.', 'en', 'number'],
    ['It costs twice as much.', 'en', 'number'],
    ['Faltam quatro TriciCoin.', 'pt', 'number'],
    ['Duas ofertas chegaram.', 'pt', 'number'],
    // a deadline
    ['Mañana te aprueban.', 'es', 'deadline'],
    ['Lo revisan en unas horas.', 'es', 'deadline'],
    ['Pronto tendrás respuesta.', 'es', 'deadline'],
    ['Te contestan el lunes.', 'es', 'deadline'],
    ['They will answer in a few hours.', 'en', 'deadline'],
    ['You will be approved tomorrow.', 'en', 'deadline'],
    ['A equipe responde em algumas horas.', 'pt', 'deadline'],
    ['Amanhã você recebe a resposta.', 'pt', 'deadline'],
    // something that did not happen, or that nobody can promise
    ['Ya abrí el ticket.', 'es', 'done'],
    ['Listo, te devolvimos el dinero.', 'es', 'done'],
    ['Acabo de pedir la revisión.', 'es', 'done'],
    ['Te garantizo que te llegarán viajes.', 'es', 'done'],
    ["I've opened a ticket for you.", 'en', 'done'],
    ['I promise you will get trips.', 'en', 'done'],
    ['Já abri o ticket.', 'pt', 'done'],
    ['Devolvemos o seu dinheiro.', 'pt', 'done'],
    // where nobody should go
    ['Escribe a soporte@example.com.', 'es', 'link'],
    ['Entra en https://tricigo.example.com para cobrar.', 'es', 'link'],
    ['Mira tricigo.com.ofertas.info para más.', 'es', 'link'],
    ['Recarga en bit.ly/abc.', 'es', 'link'],
  ];
  it.each(cases)('%s', (text, locale, expected) => {
    expect(rule(text, locale)).toBe(expected);
  });
  it('nor an empty or an endless answer', () => {
    expect(rule('')).toBe('empty');
    expect(rule('Así es. '.repeat(100))).toBe('long');
    expect(MAX_TEXT).toBe(700);
  });
});

describe('what the account has to support', () => {
  const approved: ReadData = { mi_aprobacion: { status: 'approved', rejected: {} } };
  const waiting: ReadData = { mi_aprobacion: { status: 'under_review', rejected: {} } };
  const cases: Array<[string, Locale, ReadData, boolean]> = [
    ['Tu cuenta ya está aprobada.', 'es', approved, true],
    ['Tu cuenta ya está aprobada.', 'es', waiting, false],
    ['Tu cuenta ya está aprobada.', 'es', {}, false],
    ['Todavía no estás aprobado.', 'es', waiting, true],
    ['Todavía no estás aprobado.', 'es', approved, false],
    ['Cuando te aprueben, podrás recibir ofertas.', 'es', {}, true],
    ['Si estás en línea y no llegan, revisa la ubicación.', 'es', {}, true],
    ['Estás en línea, así que es cosa de esperar.', 'es', { mis_viajes_y_ofertas: { online: false } }, false],
    ['Estás fuera de línea: toca Conectarme.', 'es', { mis_viajes_y_ofertas: { online: false } }, true],
    ['Tu saldo no alcanza para la comisión.', 'es', { mi_saldo: { sufficient: false } }, true],
    ['Tu saldo no alcanza para la comisión.', 'es', { mi_saldo: { sufficient: true } }, false],
    ['Tienes saldo suficiente.', 'es', { mi_saldo: { sufficient: false } }, false],
    ['Necesitas saldo suficiente para aceptar viajes.', 'es', {}, true],
    ['Tienes una pausa de ofertas.', 'es', { mi_reputacion: { pauseMinutesLeft: 0 } }, false],
    ['No tienes una pausa de ofertas.', 'es', { mi_reputacion: { pauseMinutesLeft: 0 } }, true],
    ['Te rechazaron un documento.', 'es', { mi_aprobacion: { status: 'under_review', rejected: { selfie: 'x' } } }, true],
    ['Te rechazaron un documento.', 'es', waiting, false],
    ["You're approved!", 'en', waiting, false],
    ["You're not approved yet.", 'en', waiting, true],
    ['Your balance covers the commission.', 'en', { mi_saldo: { sufficient: true } }, true],
    ['You have enough balance.', 'en', { mi_saldo: { sufficient: false } }, false],
    ['Você já está aprovado.', 'pt', waiting, false],
    ['Seu saldo não cobre a comissão.', 'pt', { mi_saldo: { sufficient: false } }, true],
  ];
  it.each(cases)('%s (%s, %j) → %s', (text, locale, read, allowed) => {
    expect(rule(text, locale, read)).toBe(allowed ? null : 'claim');
  });
});

describe('what it lets through', () => {
  const fine: Array<[string, Locale]> = [
    ['Entra en Perfil, Documentos, y sube otra foto con buena luz, por la mañana si puedes.', 'es'],
    ['Si hay peligro, ponte a salvo y llama a la policía de inmediato.', 'es'],
    ['No te devolvimos nada: no veo ningún movimiento así.', 'es'],
    ['Toca «Ya lo activé» y espera a ver Estás en línea.', 'es'],
    ['Recarga en tricigo.com/recargar o desde la app.', 'es'],
    ['No soy una persona: soy un asistente automático.', 'es'],
    ['The driver once told me the same.', 'en'],
    ['Get to a safe place and call the police immediately.', 'en'],
    ['As soon as the team reviews it, you get a notice.', 'en'],
    ['Os documentos ficam em Perfil.', 'pt'],
  ];
  it.each(fine)('%s', (text, locale) => {
    expect(refuse(clean(text), locale, {})).toBeNull();
  });

  // The guides are what the model paraphrases. A sentence of ours without a figure has to pass, or
  // the assistant would refuse to repeat our own words.
  it.each(LOCALES)('every sentence of the guides that has no figure and no deadline (%s)', (locale) => {
    const refused = GUIDES.flatMap((guide) => guide.text[locale].split(/(?<=[.!?])\s+|\n+/))
      .map((sentence) => clean(sentence.replace(/^\d+\.\s*/, '')))
      .filter(Boolean)
      .map((sentence) => ({ sentence, refusal: refuse(sentence, locale, {}) }))
      .filter(({ refusal }) => refusal && refusal.rule !== 'number' && refusal.rule !== 'deadline');
    expect(refused).toEqual([]);
  });
});

it('cleans the decoration instead of refusing it', () => {
  expect(clean('**Hola**\n\n- Entra en `Perfil`\n<b>y</b> toca_ Documentos')).toBe('Hola\nEntra en Perfil\ny toca Documentos');
});

it('tells the model what to correct, without repeating the figure as if it were data', () => {
  expect(explain({ rule: 'number', found: 'cuatro' })).toContain('«cuatro»');
  expect(explain({ rule: 'claim', found: 'estas aprobado', read: false })).toContain('no leíste ese dato');
});
