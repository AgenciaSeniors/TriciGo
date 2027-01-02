import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AssistantApproval, AssistantBalance, AssistantFacts, AssistantTrips } from '@tricigo/types';
import { ASSISTANT_CHARACTERS, assistantHeadline, isAssistantCharacter, isRiderCharacter, RIDER_CHARACTERS } from '../assistant';
import { requiredDocumentTypes } from '../vehicleRequirements';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const APPROVAL: AssistantApproval = {
  status: 'approved', reason: null, submittedAt: null, vehicle: { type: 'moto', review: 'approved', reason: null }, missing: [], inReview: [],
  rejected: {}, lastRequestHoursAgo: null, canRequestReview: false,
};
const BALANCE: AssistantBalance = { balanceTriciCoin: 5000, commissionPercent: 15, commissionTriciCoin: 117, sufficient: true, frozen: false };
const TRIP = { id: 'r-1', status: 'completed', at: '2026-12-23T10:00:00Z', payment: 'cash', fareTriciCoin: 3000, commissionTriciCoin: 450, netTriciCoin: 2550 };
const TRIPS: AssistantTrips = { online: true, requestsLast24h: 3, rides: [TRIP], blockers: [], warnings: [] };
const facts = (changes: { approval?: Partial<AssistantApproval>; balance?: Partial<AssistantBalance>; trips?: Partial<AssistantTrips>; pause?: number } = {}): AssistantFacts => ({
  firstName: 'Eduardo', approval: { ...APPROVAL, ...changes.approval }, balance: { ...BALANCE, ...changes.balance },
  trips: { ...TRIPS, ...changes.trips }, reputation: { pauseMinutesLeft: changes.pause ?? 0 },
});
const headline = (changes?: Parameters<typeof facts>[0]) => assistantHeadline(facts(changes), NOW);

describe('what a character says first', () => {
  // Everything wrong at the same time; each step solves the first thing on the list.
  const all = { missing: ['selfie'], rejected: { national_id: 'Borrosa' }, vehicle: { type: 'moto', review: 'rejected', reason: 'La chapa no se lee' } };
  const rest = { balance: { balanceTriciCoin: 17, sufficient: false }, pause: 30, trips: { online: false } };
  it.each([
    ['suspended', { approval: { ...all, status: 'suspended', reason: 'Quejas' }, ...rest }, { mood: 'serious', action: 'ticket', reason: 'Quejas' }],
    ['rejected', { approval: { ...all, status: 'rejected' }, ...rest }, { mood: 'serious', action: 'documents', reason: 'Borrosa', documents: ['national_id'] }],
    ['not_sent', { approval: { ...all, status: 'pending_verification' }, ...rest }, { action: 'registration', documents: ['selfie'] }],
    ['not_sent_ready', { approval: { status: 'pending_verification' }, ...rest }, { action: 'registration', documents: [] }],
    ['document_rejected', { approval: { ...all, status: 'under_review' }, ...rest }, { mood: 'serious', action: 'documents', documents: ['national_id'], reason: 'Borrosa' }],
    ['document_missing', { approval: { ...all, status: 'under_review', rejected: {} }, ...rest }, { action: 'documents', documents: ['selfie'] }],
    ['under_review', { approval: { status: 'under_review', canRequestReview: true }, ...rest }, { action: 'review', mood: 'normal' }],
    ['under_review', { approval: { status: 'under_review' }, ...rest }, { action: null }],
    ['vehicle_rejected', { approval: { vehicle: all.vehicle }, ...rest }, { mood: 'serious', action: 'vehicles', reason: 'La chapa no se lee' }],
    ['vehicle_in_review', { approval: { vehicle: { type: 'moto', review: 'pending', reason: null } }, ...rest }, { mood: 'normal', action: null }],
    ['wallet_frozen', { ...rest, balance: { ...rest.balance, frozen: true } }, { mood: 'serious', action: 'ticket' }],
    ['balance_short', { ...rest }, { mood: 'serious', action: 'recharge', amount: 100 }],
    ['paused', { ...rest, balance: {} }, { mood: 'serious', action: null, amount: 30 }],
    ['offline', { trips: rest.trips }, { action: 'connect' }],
    ['unknown', { trips: { blockers: ['vehicle'] } }, { mood: 'normal', action: null }],
    ['unknown', { trips: { warnings: ['no_signal', 'alerts'] } }, { mood: 'normal' }],
    ['no_alerts', { trips: { warnings: ['alerts'] } }, { mood: 'normal', action: null }],
    ['last_trip', {}, { mood: 'glad', amount: 2550, payment: 'cash' }],
    ['last_trip', { trips: { rides: [{ ...TRIP, payment: 'tricicoin' }] } }, { amount: 2550, payment: 'tricicoin' }],
    // What Ganancias says it left: with the tip and what TriciGo paid for the discount.
    ['last_trip', { trips: { rides: [{ ...TRIP, netTriciCoin: 2900 }] } }, { amount: 2900 }],
    // Without its commission nobody knows what it left: it is not said.
    ['ready', { trips: { rides: [{ ...TRIP, commissionTriciCoin: null, netTriciCoin: null }] } }, { amount: null }],
    ['ready', { trips: { rides: [{ ...TRIP, at: '2026-12-21T10:00:00Z' }] } }, { mood: 'glad', action: null }],
    ['ready', { trips: { rides: [{ ...TRIP, status: 'canceled', fareTriciCoin: null }] } }, { amount: null }],
  ] as Array<[string, Parameters<typeof facts>[0], object]>)('%s', (kind, changes, expected) => {
    expect(headline(changes)).toMatchObject({ kind, ...expected });
  });

  it('says nothing about an account it could not read', () => {
    expect(assistantHeadline({}, NOW)).toMatchObject({ kind: 'unknown', action: null });
    // Nobody read whether something stops the offers: it is not "everything is in order".
    expect(assistantHeadline({ approval: APPROVAL, balance: null, trips: null, reputation: null }, NOW).kind).toBe('unknown');
    expect(headline({ balance: { sufficient: null, commissionTriciCoin: null, balanceTriciCoin: 0 } }).kind).toBe('last_trip');
  });

  it('always leaves three buttons to tap', () => {
    for (const changes of [{}, { approval: { status: 'suspended' as const } }, { approval: { status: 'under_review' as const } }, { pause: 5 }, { trips: { online: false } }, { balance: { frozen: true } },
      { trips: { warnings: ['alerts'] } }, { approval: { vehicle: { type: 'moto', review: 'pending', reason: null } } }]) {
      const { action, questions } = headline(changes);
      expect((action ? 1 : 0) + questions.length).toBeGreaterThanOrEqual(2);
      expect(new Set(questions).size).toBe(questions.length);
    }
  });
});

it('knows the four of La Piquera', () => {
  expect(ASSISTANT_CHARACTERS.map((character) => character.id)).toEqual(['pancho', 'yani', 'rafa', 'mariela']);
  expect(isAssistantCharacter('rafa')).toBe(true);
  expect(isAssistantCharacter('admin')).toBe(false);
});

it('and the four of La Parada, the passenger ones', () => {
  expect(RIDER_CHARACTERS).toEqual([
    { id: 'nena', name: 'Nena', place: 'Matanzas' }, { id: 'yoel', name: 'Yoel', place: 'Holguín' },
    { id: 'keyla', name: 'Keyla', place: 'Cienfuegos' }, { id: 'chago', name: 'Chago', place: 'Viñales' },
  ]);
  expect(isRiderCharacter('nena')).toBe(true);
  expect(isRiderCharacter('pancho')).toBe(false);
  // The function has its own copy: Deno does not import this package.
  const types = readFileSync(new URL('../../../../supabase/functions/driver-assistant/types.ts', import.meta.url), 'utf8');
  expect(types).toContain(`RIDER_CHARACTERS: readonly RiderCharacter[] = [${RIDER_CHARACTERS.map(({ id }) => `'${id}'`).join(', ')}];`);
});

// The database cannot import requiredDocumentTypes: 00801 keeps a copy for what is missing.
it('the assistant and the panel ask for the same documents', () => {
  const sql = readFileSync(new URL('../../../../supabase/migrations/00801_driver_assistant.sql', import.meta.url), 'utf8');
  const [, bicycle, motor] = /= 'bicicleta'\s+THEN '\{([^}]+)\}'\s+ELSE '\{([^}]+)\}' END::public\.document_type\[\]/.exec(sql)!;
  expect([...bicycle!.split(',')].sort()).toEqual([...requiredDocumentTypes('bicicleta')].sort());
  expect([...motor!.split(',')].sort()).toEqual([...requiredDocumentTypes('moto')].sort());
});
