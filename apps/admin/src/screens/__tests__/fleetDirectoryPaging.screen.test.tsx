// TG-199. Equal timestamps make the ID tie breaker observable at both boundaries.
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Businesses from '@/app/businesses/page';
import { at, id, params, serve } from './pagingFixture';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

it.each([1, 19, 20, 21, 39, 40, 41])('stops at the last visible company of %i', async count => {
  const backend = installFakeSupabase();
  const rows = Array.from({ length: count }, (_, i) => ({
    id: id(i), name: 'Company ' + id(i), status: 'pending', created_at: at, current_month_spent: 0,
  }));
  const calls = serve(backend, 'corporate_accounts', [...rows].reverse());
  const lookups: string[][] = [];
  backend.onPath('/rest/v1/driver_fleets', req => {
    lookups.push(params(req).get('corporate_account_id')!.slice(4, -1).split(','));
    return json([]);
  });
  const next = () => getButton(tr('pagination.next_page', { ns: 'admin' }));
  await renderScreen(Businesses);
  for (let offset = 0; offset < count; offset += 20) {
    if (offset) await press(next());
    const expected = rows.slice(offset, offset + 20).map(row => row.id);
    // The phone cards: the table links the name of each company too, and CSS shows one of the two.
    const ids = Array.from(document.querySelectorAll('ul a[href^="/businesses/"]'), a => a.getAttribute('href')!.split('/').pop());
    expect.soft(isDisabled(next())).toBe(offset + 20 >= count);
    expect.soft(ids).toEqual(expected);
    expect.soft(lookups.splice(0)).toEqual([expected, expected]);
    const query = calls.lastPage();
    expect.soft(query.get('offset')).toBe(String(offset));
    expect.soft(query.get('limit')).toBe('21');
    expect.soft(query.get('order')).toBe('created_at.desc.nullslast,id.asc');
    expect.soft(query.get('select')).toBe('id,name,is_fleet_owner,contact_phone,contact_email,status,current_month_spent,monthly_budget_trc,created_at');
  }
});
