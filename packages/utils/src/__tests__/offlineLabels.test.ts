// The offline banner of both apps names each queued action and how long ago it
// was queued. The helpers only knew Spanish and English, and an action they did
// not list ("ride.complete", the driver's) showed as its raw name; in English
// the banner read "Syncing 1/2: Cancelar viaje..." (follow-up of TG-92). Now
// they give a key and numbers, and the banner translates them.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getOfflineActionKey, getOfflineUnsentKey, timeAgoUnits } from '../offlineLabels';

const ACTIONS = ['ride.cancel', 'ride.complete', 'review.submit', 'incident.sos', 'support.createTicket', 'location.flush'];

function lookup(lang: string, key: string): unknown {
  const file = join(__dirname, '../../../i18n/src/locales', lang, 'common.json');
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), JSON.parse(readFileSync(file, 'utf8')));
}

describe('offline queue actions', () => {
  it.each(ACTIONS)('%s has a key in es, en and pt, and its default is the Spanish', (action) => {
    const entry = getOfflineActionKey(action);
    expect(entry).not.toBeNull();
    for (const lang of ['es', 'en', 'pt']) expect(typeof lookup(lang, entry!.key), `${lang} ${entry!.key}`).toBe('string');
    expect(lookup('es', entry!.key)).toBe(entry!.defaultLabel);
  });

  it('has no key for an action it does not know', () => {
    expect(getOfflineActionKey('some.other')).toBeNull();
  });
});

describe('an action that could not be sent (TG-334)', () => {
  it.each([
    ['review.submit', 'No pudimos enviar tu calificación del viaje'],
    ['support.createTicket', 'No pudimos enviar tu ticket de soporte'],
    ['some.other', 'Hay algo que no pudimos enviar'],
  ])('%s says so in es, en and pt', (action, spanish) => {
    const key = getOfflineUnsentKey(action);
    expect(lookup('es', key)).toBe(spanish);
    for (const lang of ['en', 'pt']) expect(typeof lookup(lang, key), `${lang} ${key}`).toBe('string');
  });
});

describe('timeAgoUnits', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  it('says now under a minute, minutes under an hour, hours after', () => {
    expect(timeAgoUnits(now - 30_000, now)).toEqual({ unit: 'now', count: 0 });
    expect(timeAgoUnits(now - 5 * 60_000, now)).toEqual({ unit: 'minutes', count: 5 });
    expect(timeAgoUnits(now - 3 * 3_600_000, now)).toEqual({ unit: 'hours', count: 3 });
  });

  it('says now for a time in the future (a phone clock ahead)', () => {
    expect(timeAgoUnits(now + 120_000, now)).toEqual({ unit: 'now', count: 0 });
  });
});
