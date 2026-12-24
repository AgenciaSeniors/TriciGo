// TG-142 D13 (Eduardo, 2026-12-20): Referidos marks both sides of a crossed invite, counts complete
// periods of 24 hours, says whether the invited person traveled and shows the server's amount
// (admin_referral_review, 00799). Rewarding reads the amount again before it pays.
// That the server's quote is what admin_reward_referral pays is checked against the real functions in
// supabase/tests/00799 (A3). The prize and the welcome go into a wallet, so they read in TriciCoin.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Referrals from '@/app/referrals/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));

const at = (key: string, options: Record<string, unknown> = {}) => tr(`referrals.${key}`, { ns: 'admin', ...options });
const REVIEW = '/rest/v1/rpc/admin_referral_review';
const REWARD = '/rest/v1/rpc/admin_reward_referral';

const ref = (id: string, status = 'pending') => ({
  id, code: `COD-${id}`, status, referrer_id: `de-${id}`, referee_id: `a-${id}`, bonus_amount: 500, created_at: '2026-12-10T12:00:00Z',
  referrer: { full_name: `Invita ${id}` }, referee: { full_name: `Entra ${id}` },
});
const review = (id: string, over: Record<string, unknown> = {}) => ({
  referral_id: id, crossed_referral_id: null, crossed_status: null, pending_days: 3, referrer_cup: 500, invitee_cup: 0,
  phone_rewarded: false, invitee_rides: 0, ...over,
});

let backend: FakeSupabase;
let rows: ReturnType<typeof ref>[];
let reviews: ReturnType<typeof review>[];

beforeEach(() => {
  rows = [ref('A')];
  reviews = [review('A')];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/referrals', (req) => restRowsResponse(req, rows));
  backend.onPath(REVIEW, (req) => {
    const ids = (req.body as { p_referral_ids: string[] }).p_referral_ids;
    return json(reviews.filter((r) => ids.includes(r.referral_id)));
  });
  backend.onPath(REWARD, () => json(null));
});

const open = async () => {
  await renderScreen(() => <AdminToastProvider><Referrals /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain(`COD-${rows[0]!.id}`));
};
const rowOf = (id: string) => Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes(`COD-${id}`))!;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const paid = () => backend.requests.filter((r) => r.path === REWARD).map((r) => r.body);
const askToReward = (id = 'A') => press(Array.from(rowOf(id).querySelectorAll('button')).find((b) => b.textContent === at('action_reward'))!);
const confirm = () => press(getButton(at('reward_submit')));

describe('what each row says', () => {
  it('marks both sides of a crossed invite, and explains it once', async () => {
    rows = [ref('A'), ref('B', 'rewarded'), ref('C')];
    reviews = [
      review('A', { crossed_referral_id: 'B', crossed_status: 'rewarded' }),
      review('B', { crossed_referral_id: 'A', crossed_status: 'pending', pending_days: null }), review('C'),
    ];
    await open();
    for (const id of ['A', 'B']) expect(rowOf(id).textContent).toContain(at('crossed'));
    expect(rowOf('C').textContent).not.toContain(at('crossed'));
    expect(document.querySelector('[role="note"]')!.textContent).toBe(at('crossed_note'));
  });

  it('has no note when nothing is crossed', async () => {
    await open();
    expect(document.querySelector('[role="note"]')).toBeNull();
  });

  it('counts complete days, says who traveled and shows the amount of the server, not the stored one', async () => {
    rows = [ref('A'), ref('B'), ref('C', 'rewarded'), ref('D', 'invalidated'), ref('E')];
    reviews = [
      review('A', { pending_days: 0, referrer_cup: 1000, invitee_cup: 250 }),
      review('B', { pending_days: 1, invitee_rides: 4 }),
      review('C', { pending_days: null, referrer_cup: 750, invitee_cup: null, invitee_rides: 2 }),
      review('D', { pending_days: null, referrer_cup: null, invitee_cup: null }),
      review('E', { pending_days: 12, phone_rewarded: true }),
    ];
    await open();
    expect(rowOf('A').textContent).toContain(at('pending_less_than_day'));
    expect(rowOf('A').textContent).toContain('1,000 TriciCoin+ 250 TriciCoin de bienvenida');
    expect(rowOf('B').textContent).toContain('Pendiente hace 1 día');
    expect(rowOf('B').textContent).toContain('Sí · 4');
    expect(rowOf('C').textContent).toContain('750 TriciCoin');
    expect(rowOf('C').textContent).not.toContain('Pendiente');
    expect(rowOf('D').textContent).not.toContain('TriciCoin');
    expect(rowOf('E').textContent).toContain('Pendiente hace 12 días');
    expect(rowOf('E').textContent).toContain(at('phone_rewarded'));
  });

  it('without the review the list stays, a pending amount is not invented, and it can be tried again', async () => {
    rows = [ref('A'), ref('B', 'rewarded')];
    const ok = (req: { body?: unknown }) => json([review('A', { referrer_cup: 1000 }), review('B', { pending_days: null })].filter(() => !!req));
    backend.onPath(REVIEW, () => json({ message: 'boom' }, { status: 500 }));
    await open();
    await waitFor(() => expect(screenText()).toContain(at('review_error')));
    expect(rowOf('A').textContent).not.toContain('TriciCoin');
    expect(rowOf('B').textContent).toContain('500 TriciCoin');
    backend.onPath(REVIEW, ok);
    await press(queryAllButtons(at('review_retry'))[0]!);
    await waitFor(() => expect(rowOf('A').textContent).toContain('1,000 TriciCoin'));
    expect(screenText()).not.toContain(at('review_error'));
  });
});

describe('rewarding one', () => {
  // Every row was stored with bonus_amount 500 when the code was applied.
  it.each([
    ['a rider, with no welcome', { referrer_cup: 500, invitee_cup: 0 }, ['Invita A recibe 500 TriciCoin.']],
    ['a rider, with the welcome', { referrer_cup: 500, invitee_cup: 200 },
      ['Invita A recibe 500 TriciCoin.', 'Entra A recibe 200 TriciCoin de bienvenida.']],
    ['an approved driver', { referrer_cup: 1000, invitee_cup: 300 },
      ['Invita A recibe 1,000 TriciCoin.', 'Entra A recibe 300 TriciCoin de bienvenida.']],
    ['amounts changed after the code was applied', { referrer_cup: 800, invitee_cup: 250 },
      ['Invita A recibe 800 TriciCoin.', 'Entra A recibe 250 TriciCoin de bienvenida.']],
  ])('before paying it says what the server pays: %s', async (_who, quote, lines) => {
    reviews = [review('A', { ...quote, invitee_rides: 1 })];
    await open();
    await askToReward();
    expect(dialog()!.querySelector('p')!.textContent).toBe(lines.join('\n'));
    expect(paid()).toEqual([]);
  });

  it('says what each person gets with the figures of that moment, and pays once', async () => {
    await open();
    // Approved as a driver after the list was read.
    reviews = [review('A', { referrer_cup: 1000, invitee_cup: 250 })];
    await askToReward();
    const text = dialog()!.textContent!;
    expect(text).toContain('Invita A recibe 1,000 TriciCoin.');
    expect(text).toContain('Entra A recibe 250 TriciCoin de bienvenida.');
    expect(text).toContain(at('reward_not_traveled'));
    expect(paid()).toEqual([]);
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at('reward_success')));
    expect(paid()).toEqual([{ p_referral_id: 'A' }]);
  });

  it('warns about a crossed invite, and does not mention a welcome of 0 or a trip already made', async () => {
    reviews = [review('A', { crossed_referral_id: 'X', crossed_status: 'pending', invitee_rides: 2 })];
    await open();
    await askToReward();
    const text = dialog()!.textContent!;
    expect(text).toContain(at('reward_crossed'));
    expect(text).not.toContain('bienvenida');
    expect(text).not.toContain(at('reward_not_traveled'));
  });

  it('if the amount changes while the dialog is open, it asks again with the new one', async () => {
    await open();
    await askToReward();
    reviews = [review('A', { referrer_cup: 1000 })];
    await confirm();
    await waitFor(() => expect(dialog()?.textContent).toContain('Invita A recibe 1,000 TriciCoin.'));
    expect(dialog()!.textContent).toContain(at('reward_changed'));
    expect(paid()).toEqual([]);
    await confirm();
    await waitFor(() => expect(paid()).toHaveLength(1));
  });

  it.each([
    ['the server cannot say how much', 'reward_quote_error', () => backend.onPath(REVIEW, () => json({ message: 'boom' }, { status: 500 }))],
    ['it is not pending any more', 'reward_not_pending', () => { reviews = [review('A', { pending_days: null })]; }],
    ['it is gone', 'reward_not_pending', () => { reviews = []; }],
    ['the phone was already paid', 'reward_phone_taken', () => { reviews = [review('A', { phone_rewarded: true })]; }],
    ['the amount is 0', 'reward_zero', () => { reviews = [review('A', { referrer_cup: 0 })]; }],
  ])('%s: it says so and pays nothing, before and after the dialog', async (_what, message, change) => {
    await open();
    await askToReward();
    change();
    await confirm();
    await waitFor(() => expect(screenText()).toContain(at(message)));
    expect(dialog()).toBeNull();
    await askToReward();
    expect(dialog()).toBeNull();
    expect(paid()).toEqual([]);
  });
});
