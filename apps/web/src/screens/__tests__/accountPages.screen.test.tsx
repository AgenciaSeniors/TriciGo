// ============================================================
// What the account pages say when they do not know (TG-17).
//
// Saved places, recurring rides, referrals and the company account took a read
// that failed for an empty answer: «No tienes lugares guardados», «Próximamente»,
// a bonus of 500 that nobody set, a company balance of 0, a request form for
// somebody who already has a company. Each part now says that it could not be
// read, and reads it again.
//
// The backend is the fake Supabase over HTTP: the services are the real ones.
// ============================================================

import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { countedRowsResponse, emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.params,
  usePathname: () => '/profile',
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="map" /> }));

import CorporatePage from '@/app/profile/corporate/page';
import RecurringRidesPage from '@/app/profile/recurring-rides/page';
import ReferralPage from '@/app/profile/referral/page';
import SavedLocationsPage from '@/app/profile/saved-locations/page';

const ANA = { id: '11111111-1111-4111-8111-111111111111', phone: '+5355550101' };
const BETO = { id: '22222222-2222-4222-8222-222222222222', phone: '+5355550102' };
const FRIEND = '33333333-3333-4333-8333-333333333333';

const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });
const failed = () => json({ code: 'XX000', message: 'failed' }, { status: 400 });
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent ?? '');

let backend: FakeSupabase;

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn(ANA);
});

const requests = (method: string, path: string) => backend.requests.filter((r) => r.method === method && r.path.startsWith(path));

/** Reads fail, the page says `error` and never `never`; then they work and `shows` is on the page. */
async function failsAndComesBack({ page, path, error, never, back, shows }: {
  page: React.ComponentType; path: string; error: string; never: string; back: () => void; shows: string;
}) {
  backend.onPath(path, failed);
  await renderScreen(page);
  await waitFor(() => expect(alerts().join()).toContain(error));
  expect(screenText()).not.toContain(never);
  back();
  await press(getButton(tr('retry')));
  await waitFor(() => expect(screenText()).toContain(shows));
  expect(alerts()).toEqual([]);
}

describe('/profile/saved-locations', () => {
  const profile = (locations: unknown[]) => backend.onPath('/rest/v1/customer_profiles', (req) =>
    restRowsResponse(req, [{ id: 'p-1', user_id: ANA.id, saved_locations: locations }]));
  const HOME = { label: 'Casa', address: 'Calle 23 #100, La Habana', latitude: 23.13, longitude: -82.38, kind: 'home' };

  it('that could not be read is not an empty list', () => failsAndComesBack({
    page: SavedLocationsPage,
    path: '/rest/v1/customer_profiles',
    error: web('account.locations_load_error'),
    never: tr('web.no_saved_locations'),
    back: () => profile([HOME]),
    shows: 'Calle 23 #100',
  }));

  it('the first place is added from the empty page, which shows no map', async () => {
    profile([]);
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain(tr('web.no_saved_locations')));
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
    await press(getButton(tr('web.add_location')));
    expect(document.getElementById('saved-location-name')).not.toBeNull();
    expect(document.querySelector('[data-testid="map"]')).not.toBeNull();
  });

  it('another account in the same tab gets neither the places nor the form half filled', async () => {
    backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [
      req.path.includes(BETO.id) ? { id: 'p-2', user_id: BETO.id, saved_locations: [] } : { id: 'p-1', user_id: ANA.id, saved_locations: [HOME] },
    ]));
    await renderScreen(SavedLocationsPage);
    await waitFor(() => expect(screenText()).toContain('Calle 23 #100'));
    await press(getButton(tr('web.add_location')));
    await typeInto(document.getElementById('saved-location-name') as HTMLInputElement, 'Médico');
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(screenText()).toContain(tr('web.no_saved_locations')));
    expect(screenText()).not.toContain('Calle 23 #100');
    expect(document.getElementById('saved-location-name')).toBeNull();
  });
});

describe('/profile/recurring-rides', () => {
  const flag = (value: boolean) => backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value }]));

  it('a flag that could not be read is not «Próximamente»', () => failsAndComesBack({
    page: RecurringRidesPage,
    path: '/rest/v1/feature_flags',
    error: tr('web.recurring_load_error'),
    never: tr('web.recurring_coming_soon'),
    back: () => flag(false),
    shows: tr('web.recurring_coming_soon'),
  }));

  it('rides that could not be read are not «sin viajes»', () => {
    flag(true);
    return failsAndComesBack({
      page: RecurringRidesPage,
      path: '/rest/v1/recurring_rides',
      error: tr('web.recurring_load_error'),
      never: tr('web.recurring_empty'),
      back: () => backend.onPath('/rest/v1/recurring_rides', (req) => emptyRestResponse(req)),
      shows: tr('web.recurring_empty'),
    });
  });
});

describe('/profile/recurring-rides, a change that was saved', () => {
  const RIDE = {
    id: 'rr1', customer_id: ANA.id, status: 'active',
    pickup_address: 'Calle 23 #100, Vedado', pickup_latitude: 23.14, pickup_longitude: -82.38,
    dropoff_address: 'Obispo #305, La Habana Vieja', dropoff_latitude: 23.141, dropoff_longitude: -82.351,
    days_of_week: [1, 3], time_of_day: '08:30:00', service_type: 'moto_standard', payment_method: 'cash',
    next_occurrence_at: null, created_at: '2026-11-01T10:00:00Z',
  };

  /** The list can be read once; after that only the saves answer. */
  beforeEach(async () => {
    backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
    let reads = 0;
    backend.onPath('/rest/v1/recurring_rides', (req) => {
      if (req.method === 'PATCH') return restRowsResponse(req, [{ ...RIDE, ...(req.body as object) }]);
      return ++reads > 1 ? failed() : restRowsResponse(req, [RIDE]);
    });
    await renderScreen(RecurringRidesPage);
    await waitFor(() => expect(screenText()).toMatch(/8:30\sa\.\s?m\./));
  });

  it('shows at once, without asking for the list again: paused', async () => {
    await press(getButton(tr('web.recurring_pause')));
    await waitFor(() => expect(screenText()).toContain(tr('web.recurring_status_paused')));
    expect(getButton(tr('web.recurring_resume'))).toBeTruthy();
    expect(alerts()).toEqual([]);
  });

  it('shows at once: deleted', async () => {
    await press(getButton(tr('web.recurring_delete')));
    await press(document.querySelector<HTMLElement>('[role="alertdialog"] button:last-of-type, [role="dialog"] button:last-of-type')!);
    await waitFor(() => expect(screenText()).toContain(tr('web.recurring_empty')));
    expect(screenText()).not.toContain('Obispo #305');
  });
});

describe('/profile/referral', () => {
  beforeEach(() => {
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('MYCODE01'));
  });

  it('that could not be read is not «nadie invitado»', () => failsAndComesBack({
    page: ReferralPage,
    path: '/rest/v1/referrals',
    error: web('account.referral_load_error'),
    never: web('account.referral_empty'),
    back: () => backend.onPath('/rest/v1/referrals', (req) => emptyRestResponse(req)),
    shows: web('account.referral_empty'),
  }));

  it('without the amounts it promises «un bono», never a figure that nobody set', async () => {
    backend.onPath('/rest/v1/platform_config', failed);
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toContain('MYCODE01'));
    expect(screenText()).toContain(web('account.referral_lead_plain'));
    expect(screenText()).toContain(web('account.referral_step_3_plain'));
    expect(document.querySelector('main')!.textContent).not.toMatch(/\d{3} CUP|500/);
  });

  it('says that the code was copied, and that it could not be', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await renderScreen(ReferralPage);
    await press(await waitFor(() => getButton(web('account.copy_code'))));
    expect(document.querySelector('main [role="status"]')?.textContent).toBe(web('account.code_copied'));
    await press(getButton(web('account.copy_code')));
    expect(alerts()).toEqual([web('account.copy_failed')]);
    expect(writeText).toHaveBeenLastCalledWith('MYCODE01');
  });

  it('a code that was accepted says so for good, and the form is gone', async () => {
    const applied = {
      id: 'r-1', referrer_id: FRIEND, referee_id: ANA.id, code: 'ABC123', bonus_amount: 500, status: 'pending', created_at: '2026-12-01T00:00:00Z', rewarded_at: null,
    };
    backend.onPath('/rest/v1/rpc/apply_referral_code', () => json('r-1'));
    backend.onPath('/rest/v1/referrals', (req) => (req.path.includes('id=eq.r-1') ? restRowsResponse(req, [applied]) : emptyRestResponse(req)));
    await renderScreen(ReferralPage);
    const field = await waitFor(() => {
      const input = document.getElementById('referral-code');
      expect(input).not.toBeNull();
      return input as HTMLInputElement;
    });
    await typeInto(field, 'abc 123');
    expect(field.value).toBe('ABC123');
    await press(getButton(tr('web.referral_apply')));
    await waitFor(() => expect(screenText()).toContain(tr('web.referral_apply_success')));
    expect(document.getElementById('referral-code')).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(screenText()).toContain(tr('web.referral_apply_success'));
  });
});

describe('/profile/corporate', () => {
  const COMPANY = {
    id: '44444444-4444-4444-8444-444444444444', name: 'Hotel Habana', status: 'approved', created_by: ANA.id, contact_phone: '+5355550199',
    monthly_budget_trc: 50_000, per_ride_cap_trc: 0, current_month_spent: 12_000, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
  };
  const works = () => {
    backend.onPath('/rest/v1/corporate_rides', (req) => countedRowsResponse(req, []));
    backend.onPath('/rest/v1/corporate_employees', (req) =>
      restRowsResponse(req, [{ role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
    backend.onPath('/rest/v1/corporate_accounts', (req) =>
      (req.method === 'PATCH' ? json([req.body]) : restRowsResponse(req, [COMPANY])));
    backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 7_500, held: 0 }]));
    backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json([]));
  };

  it('companies that could not be read are not «sin empresa»: no request form', () => failsAndComesBack({
    page: CorporatePage,
    path: '/rest/v1/corporate_employees',
    error: web('account.company_load_error'),
    never: 'Enviar solicitud',
    back: works,
    shows: COMPANY.name,
  }));

  it('nor is a request whose state could not be read', async () => {
    backend.onPath('/rest/v1/corporate_accounts', failed);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_load_error')));
    expect(document.getElementById('company-request-submit')).toBeNull();
    backend.onPath('/rest/v1/corporate_accounts', (req) => emptyRestResponse(req));
    await press(getButton(tr('retry')));
    await waitFor(() => expect(document.getElementById('company-request-submit')).not.toBeNull());
  });

  it('a balance that could not be read is never 0, and the rest of the company still shows', async () => {
    works();
    backend.onPath('/rest/v1/rpc/get_corporate_balance', failed);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(alerts().join()).toContain(web('corporate_balance_load_error')));
    expect(document.querySelector('main dl dd')?.textContent ?? '').not.toMatch(/^0/);
    expect(screenText()).toContain(web('account.company_policies'));
    // Nothing to top up while nobody knows what there is.
    expect(queryAllButtons(web('corporate_recharge_btn'))).toHaveLength(0);
    works();
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toMatch(/7,500/));
  });

  it('employees that could not be read are not «sin empleados»', async () => {
    works();
    backend.onPath('/rest/v1/rpc/get_corporate_employees', failed);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(alerts().join()).toContain(web('account.company_employees_error')));
    expect(screenText()).not.toContain(web('corporate_no_employees'));
    expect(queryAllButtons(web('corporate_add_employee'))).toHaveLength(0);
  });

  it('a person who was added shows at once, also when the list cannot be read again', async () => {
    works();
    await renderScreen(CorporatePage);
    await press(await waitFor(() => getButton(web('corporate_add_employee'))));
    backend.onPath('/rest/v1/rpc/get_corporate_employees', failed);
    backend.onPath('/rest/v1/rpc/find_user_by_phone', () => json([{ id: FRIEND }]));
    backend.onPath('/rest/v1/corporate_employees', (req) => (req.method === 'POST'
      ? json({ id: 'e-1', is_active: true, ...(req.body as object) }, { status: 201 })
      : restRowsResponse(req, [])));
    await typeInto(document.getElementById(`employee-${COMPANY.id}`) as HTMLInputElement, '55512345');
    await press(getButton(web('corporate_add_employee')));
    await waitFor(() => expect(screenText()).toContain('5551 2345'));
    expect(screenText()).not.toContain(web('corporate_no_employees'));
  });

  it('the rules take whole limits and both hours, and say which one is missing', async () => {
    works();
    await renderScreen(CorporatePage);
    await press(await waitFor(() => getButton(web('corporate_edit_policies_btn'))));
    const save = () => document.getElementById(`rules-${COMPANY.id}`) as HTMLButtonElement;
    const field = (name: string) => document.getElementById(`${name}-${COMPANY.id}`) as HTMLInputElement;

    await typeInto(field('budget'), '1000.5');
    expect(isDisabled(save())).toBe(true);
    expect(alerts()).toEqual([web('account.company_whole_limits')]);
    await typeInto(field('budget'), '');
    await typeInto(field('from'), '08:00');
    expect(isDisabled(save())).toBe(true);
    expect(document.getElementById(save().getAttribute('aria-describedby')!)?.textContent).toBe(web('account.company_hours_both'));
    await typeInto(field('to'), '18:00');
    await press(save());
    await waitFor(() => expect(screenText()).toContain(web('corporate_saved')));
    // An empty budget is 0: no limit.
    expect(requests('PATCH', '/rest/v1/corporate_accounts')[0]!.body).toMatchObject({
      monthly_budget_trc: 0, allowed_hours_start: '08:00', allowed_hours_end: '18:00',
    });
    expect(screenText()).toMatch(/8:00\sa\.\s?m\. – 6:00\sp\.\s?m\./);
  });
});
