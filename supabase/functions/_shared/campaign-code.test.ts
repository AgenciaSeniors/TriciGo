// The panel offers a code with campaignCodeStatus of @tricigo/utils and send-campaign checks it again
// with the copy next to this file. Both have to answer the same: this runs both.
import { describe, expect, it } from 'vitest';

import { campaignCodeStatus as canonical } from '../../../packages/utils/src/campaignCode';
import { campaignCodeStatus, type CampaignCode } from './campaign-code';

const AT = new Date('2026-12-23T15:00:00.000Z');
const code = (over: Partial<CampaignCode> = {}): CampaignCode => ({
  is_active: true, is_public: true, grant_only: false, pending_approval: false,
  valid_from: '2026-12-01T05:00:00.000Z', valid_until: '2027-01-31T04:59:00.000Z', max_uses: 200, current_uses: 38, ...over,
});

const CASES: Array<[string, Partial<CampaignCode>, string]> = [
  ['a public, approved and active code with uses left', {}, 'active'],
  ['no end and no limit', { valid_until: null, max_uses: null, current_uses: 9999 }, 'active'],
  ['at the start', { valid_from: '2026-12-23T15:00:00.000Z' }, 'active'],
  ['a millisecond before the start', { valid_from: '2026-12-23T15:00:00.001Z' }, 'scheduled'],
  ['a millisecond before the end', { valid_until: '2026-12-23T15:00:00.001Z' }, 'active'],
  ['at the end', { valid_until: '2026-12-23T15:00:00.000Z' }, 'expired'],
  ['the last use left', { max_uses: 200, current_uses: 199 }, 'active'],
  ['no use left', { max_uses: 200, current_uses: 200 }, 'exhausted'],
  ['turned off', { is_active: false }, 'paused'],
  ['private', { is_public: false }, 'private'],
  ['an apology coupon', { grant_only: true, is_public: false }, 'private'],
  ['waiting for approval', { is_active: false, pending_approval: true }, 'pending'],
  ['waiting for approval but turned on', { pending_approval: true }, 'pending'],
];

describe('campaignCodeStatus', () => {
  it.each(CASES)('%s', (_name, over, want) => {
    expect(campaignCodeStatus(code(over), AT)).toBe(want);
    expect(canonical(code(over), AT)).toBe(want);
  });

  it('answers like the panel for every combination', () => {
    const dates = [null, '2026-12-23T14:59:59.999Z', '2026-12-23T15:00:00.000Z', '2026-12-23T15:00:00.001Z'];
    let compared = 0;
    for (const is_active of [true, false]) for (const is_public of [true, false, null]) for (const grant_only of [true, false, null])
      for (const pending_approval of [true, false, null]) for (const valid_from of dates) for (const valid_until of dates)
        for (const [max_uses, current_uses] of [[null, 5], [5, 4], [5, 5], [0, 0]] as Array<[number | null, number]>) {
          const c = { is_active, is_public, grant_only, pending_approval, valid_from, valid_until, max_uses, current_uses };
          expect(campaignCodeStatus(c, AT), JSON.stringify(c)).toBe(canonical(c, AT));
          compared += 1;
        }
    expect(compared).toBe(3456);
  });
});
