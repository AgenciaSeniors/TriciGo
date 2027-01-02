import { describe, expect, it } from 'vitest';
import { billingCountry } from './billing-country';
import { confirmedPhone, keptAnswer, netopiaBilling, netopiaRefusal, originHeaders, payerCountry } from './netopia-billing';

describe('the country of the card', () => {
  it('is the one the person chose, over the one of their phone', () => {
    expect(payerCountry('ES', '+5355550101')).toMatchObject({ ok: true, from: 'form', country: { code: 'ES', numeric: 724 } });
  });
  it('is the one of the confirmed phone when the app does not ask', () => {
    expect(payerCountry(undefined, '+5355550101')).toMatchObject({ ok: true, from: 'phone', country: { code: 'CU', numeric: 192 } });
    expect(payerCountry(null, '+12025550140')).toMatchObject({ ok: true, from: 'phone', country: { code: 'US', numeric: 840 } });
  });
  it.each([[null], ['+99912345678']])('is never made up: with the phone %j the payment does not start', (phone) => {
    expect(payerCountry(undefined, phone)).toMatchObject({ ok: false, status: 422, error: 'billing_country_required' });
  });
  // The phone changed somewhere else and the screen still had the old one.
  it.each([['+5355550101', 'ES', 'CU'], ['+34600000001', 'CU', 'ES'], [null, 'ES', null]])('of now is %s: with %s on the screen nothing starts, and it says %s', (phone, shown, country) => {
    expect(payerCountry(undefined, phone, shown)).toMatchObject({ ok: false, status: 422, error: 'billing_country_required', country });
  });
  it('starts with the one of the phone when the screen had the same', () => {
    expect(payerCountry(undefined, '+34600000001', 'ES')).toMatchObject({ ok: true, from: 'phone', country: { code: 'ES' } });
  });
  it('chosen by hand, does not look at the one the screen had', () => {
    expect(payerCountry('MX', null, 'ES')).toMatchObject({ ok: true, from: 'form', country: { code: 'MX' } });
  });
  it.each([[''], ['Cuba'], ['cu'], [192], [{ code: 'CU' }], ['XX']])('refuses %j instead of falling back to the phone', (chosen) => {
    expect(payerCountry(chosen, '+5355550101')).toMatchObject({ ok: false, status: 400, error: 'invalid_billing_country' });
  });
});

describe('the confirmed phone', () => {
  it('needs the date it was confirmed', () => {
    expect(confirmedPhone({ phone: '5355550101', phone_confirmed_at: '2026-10-01T00:00:00Z' })).toBe('+5355550101');
    expect(confirmedPhone({ phone: '+5355550101', phone_confirmed_at: '2026-10-01T00:00:00Z' })).toBe('+5355550101');
    expect(confirmedPhone({ phone: '5355550101', phone_confirmed_at: null })).toBeNull();
    expect(confirmedPhone({ phone: '5355550101' })).toBeNull();
    expect(confirmedPhone({ phone: '', phone_confirmed_at: '2026-10-01T00:00:00Z' })).toBeNull();
    expect(confirmedPhone({})).toBeNull();
  });
});

describe('the billing block', () => {
  const cuba = billingCountry('CU')!;
  it('carries what we know and leaves the rest empty', () => {
    expect(netopiaBilling({ country: cuba, email: 'ana@example.com', phone: '+5355550101', fullName: '  Ana  María Pérez ' })).toEqual({
      email: 'ana@example.com', phone: '+5355550101', firstName: 'Ana', lastName: 'María Pérez',
      city: '', country: 192, countryName: 'Cuba', state: '', postalCode: '', details: 'TriciGo wallet recharge',
    });
  });
  it.each([[null], [undefined], [''], ['   ']])('has no name for %j, not a made-up one', (fullName) => {
    expect(netopiaBilling({ country: cuba, email: 'a@b.cu', phone: null, fullName })).toMatchObject({ firstName: '', lastName: '', phone: '' });
  });
  it('says Romania only for a card from Romania', () => {
    const text = JSON.stringify(netopiaBilling({ country: cuba, email: 'a@b.cu', phone: null, fullName: null }));
    expect(text).not.toMatch(/Romania|Bucure|642|\+40/);
    expect(netopiaBilling({ country: billingCountry('RO')!, email: 'a@b.ro', phone: null, fullName: null })).toMatchObject({ country: 642, countryName: 'Romania' });
  });
});

describe('the origin of a request in the log', () => {
  it('names the headers and gives only the country', () => {
    const headers = new Headers({
      'cf-ipcountry': 'CU', 'x-forwarded-for': '203.0.113.7', 'CF-Connecting-IP': '203.0.113.7', authorization: 'Bearer secret', apikey: 'key', 'content-type': 'application/json',
    });
    expect(originHeaders(headers)).toEqual({ ipcountry: 'CU', names: ['cf-connecting-ip', 'cf-ipcountry', 'x-forwarded-for'], others: 3 });
    expect(JSON.stringify(originHeaders(headers))).not.toMatch(/203\.0\.113\.7|secret|apikey|authorization/);
  });
  it('says so when the country does not arrive', () => {
    expect(originHeaders(new Headers({ 'x-forwarded-for': '203.0.113.7' }))).toEqual({ ipcountry: null, names: ['x-forwarded-for'], others: 0 });
  });
  it('writes nothing a caller makes up', () => {
    const headers = new Headers({ 'cf-ipcountry': 'Juan Prueba +5355550199', 'x-5355550199-juan': '1', 'x-maria-perez': '1', 'cf-maria-perez': '1', 'x-real-ip': '203.0.113.7' });
    for (let i = 0; i < 90; i++) headers.set(`x-${'a'.repeat(200)}${i}`, '1');
    expect(originHeaders(headers)).toEqual({ ipcountry: 'other', names: ['cf-ipcountry', 'x-real-ip'], others: 93 });
  });
});

const PAYER = { phone: '+13055550123', email: 'ana.p+1@example.com' };
describe('what is kept of an answer of NETOPIA', () => {
  it.each([
    ['+13055550123', '***'], ['13055550123', '***'], ['+1 (305) 555-0123', '***'], ['%2B13055550123', '%2B***'],
    ['ANA.P+1@example.com', '***'], ['anaXp+1@example.com', 'anaXp+1@example.com'], ['13055550124', '13055550124'],
  ])('%s is kept as %s', (said, kept) => expect(keptAnswer(`no ${said} no`, PAYER)).toBe(`no ${kept} no`));
  it('leaves no piece of the phone or the email wherever the cut falls', () => {
    for (let before = 460; before <= 500; before++) {
      const kept = keptAnswer(`${'x'.repeat(before)}${PAYER.phone} ${PAYER.email} is not valid`, PAYER);
      expect(kept.length).toBeLessThanOrEqual(500);
      expect(kept, `${before} before`).not.toMatch(/\d|@|ana/);
    }
  });
  it('is the same answer for a payer with no phone, and a text whatever comes', () => {
    expect(keptAnswer('no 13055550123', { ...PAYER, phone: '' })).toBe('no 13055550123');
    expect(keptAnswer({ a: 1 }, PAYER)).toBe('[object Object]');
  });
});

describe("NETOPIA's refusal", () => {
  it('names the fields it complains about', () => {
    expect(netopiaRefusal({ code: '99', message: 'Validation error', details: [{ field: 'order.billing.city' }, {}, { field: 'order.billing.postalCode' }] }, PAYER))
      .toBe('Validation error (order.billing.city, order.billing.postalCode)');
    expect(netopiaRefusal({ code: '99' }, PAYER)).toBe('99');
    for (const details of [null, {}, 'order.billing.city', 7, [null, 7, { field: 9 }]]) expect(netopiaRefusal({ message: 'No', details }, PAYER)).toBe('No');
    expect(netopiaRefusal(undefined, PAYER)).toBe('NETOPIA did not return a paymentURL');
    expect(netopiaRefusal({ message: 'Invalid phone +13055550123' }, PAYER)).toBe('Invalid phone ***');
  });
});
