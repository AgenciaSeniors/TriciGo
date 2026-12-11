// ============================================================
// Rider app: the date of each referral (app/profile/referral.tsx), TG-102.
//
// It was formatted with no time zone, so a phone outside Cuba could show another day:
// a referral made at 23:50 on 9 Dec in Cuba read "10 dic 2026" in Tokyo, and one at
// 00:10 on 10 Dec read "9 dic 2026" in Los Angeles. It now uses the Cuba day
// (cubaTimeZone). The format and language are unchanged.
//
// referralService and walletService are the real ones, against a fake backend over HTTP.
// ============================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import ReferralScreen from '../../../app/profile/referral';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

function referral(n: number, createdAt: string) {
  return {
    // "Referido #<first 8 characters>" comes right before the date: end them with a letter.
    id: `${n}aaaaaaa-0000-4000-8000-000000000102`,
    referrer_id: RIDER.id,
    referee_id: `20200000-0000-4000-8000-00000000000${n}`,
    code: 'TRICI102',
    status: 'rewarded',
    bonus_amount: 500,
    transaction_id: null,
    created_at: createdAt,
    rewarded_at: createdAt,
  };
}

let backend: FakeSupabase;
let referrals: ReturnType<typeof referral>[];
const originalTz = process.env.TZ;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('TRICI102'));
  backend.onPath('/rest/v1/referrals', (req) =>
    restRowsResponse(req, req.path.includes(`referrer_id=eq.${RIDER.id}`) ? referrals : []),
  );
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

/** The date in front of " · <bonus>" on each referral row, top to bottom. */
async function referralDates(count: number): Promise<string[]> {
  await renderScreen(ReferralScreen);
  await waitFor(() => getByText('TRICI102'));
  const dates = await waitFor(() => {
    const found = screenText().match(/\d{1,2} [a-z]{3}\.? \d{4}(?= · )/g) ?? [];
    if (found.length !== count) throw new Error(`expected ${count} referral dates, got «${screenText()}»`);
    return found;
  });
  return dates;
}

// Cuba is at UTC−4 until November 2027 (cubaTimeZone).
describe.each(['Asia/Tokyo', 'America/Los_Angeles'])('referral dates with the phone in %s', (zone) => {
  beforeEach(() => {
    setDeviceTimeZone(zone);
  });

  it('are the Cuba day, around midnight and around the new year', async () => {
    referrals = [
      referral(1, '2027-01-01T04:10:00Z'), // Cuba 1 Jan 2027 00:10, Los Angeles 31 Dec 2026
      referral(2, '2027-01-01T03:58:00Z'), // Cuba 31 Dec 2026 23:58, Tokyo 1 Jan 2027
      referral(3, '2026-12-10T04:10:00Z'), // Cuba 10 Dec 00:10
      referral(4, '2026-12-10T03:50:00Z'), // Cuba 9 Dec 23:50
    ];

    expect(await referralDates(4)).toEqual(['1 ene 2027', '31 dic 2026', '10 dic 2026', '9 dic 2026']);
  }, 30000);
});
