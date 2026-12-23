import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import DisputePage from '@/app/rides/[id]/dispute/page';
import LostItemPage from '@/app/rides/[id]/lost-item/page';

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', () => json({ value: true }));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
    id: '33333333-3333-4333-8333-333333333333',
    customer_id: '11111111-1111-4111-8111-111111111111',
    status: 'completed', driver_id: '22222222-2222-4222-8222-222222222222',
    completed_at: '2026-12-19T12:00:00Z',
  }]));
  backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{
    driver_user_id: '55555555-5555-4555-8555-555555555555', driver_display_name: 'Test driver',
  }]));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});

describe('ride help keyboard focus (TG-372)', () => {
  it.each([
    ['dispute-description', DisputePage],
    ['lost-item-description', LostItemPage],
  ] as const)('%s inherits the global focus outline and keeps its text', async (id, Page) => {
    await renderScreen(Page);
    const field = await waitFor(() => {
      const element = document.getElementById(id) as HTMLTextAreaElement | null;
      expect(element).not.toBeNull();
      return element!;
    });
    expect(field.style.outline).toBe('');
    await typeInto(field, 'Test description');
    await act(async () => { field.focus(); });
    expect(document.activeElement).toBe(field);
    await act(async () => { field.blur(); });
    expect(field.value).toBe('Test description');
  });

  // These controls use both inline styles and shared local style objects.
  // A source check catches an override in either place without simulating CSS in jsdom.
  it.each([
    'app/chat/[rideId]/page.tsx',
    'app/profile/blocked-users/page.tsx',
    'app/profile/referral/page.tsx',
    'app/support/[ticketId]/page.tsx',
    'app/book/page.tsx',
    'components/AddressAutocomplete.tsx',
  ])('%s does not suppress the global focus outline', (path) => {
    const source = readFileSync(resolve(__dirname, '../..', path), 'utf8');
    expect(source).not.toMatch(/outline\s*:\s*['"]none['"]/);
  });
});

describe('lost item category reflow (TG-392)', () => {
  it('uses one to four shrinkable columns and wrapping labels, preserving selection and text', async () => {
    await renderScreen(LostItemPage);
    const field = await waitFor(() => {
      const element = document.getElementById('lost-item-description') as HTMLTextAreaElement | null;
      expect(element).not.toBeNull();
      return element!;
    });
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')];
    expect(buttons).toHaveLength(8);
    expect(buttons.map((button) => button.textContent)).toEqual(
      ['phone', 'wallet', 'bag', 'clothing', 'electronics', 'documents', 'keys', 'other'].map(
        (key) => expect.stringContaining(tr(`lost_found.category_${key}`, { ns: 'rider' })),
      ),
    );
    const grid = buttons[0]!.parentElement!;
    // The percentage floor reserves exactly four tracks and three gaps;
    // the rem floor reduces the count with larger text, and min(100%, …) permits one.
    // jsdom does not calculate track widths: this asserts the CSS contract only.
    expect(grid.style.gridTemplateColumns).toBe(
      'repeat(auto-fill, minmax(min(100%, max(6rem, calc((100% - 3 * 0.6rem) / 4))), 1fr))',
    );
    expect(grid.style.gap).toBe('0.6rem');
    for (const button of buttons) {
      expect(button.style.minWidth).toBe('0px');
      const label = button.querySelector('span:last-child') as HTMLSpanElement;
      expect(label.style.overflowWrap).toBe('anywhere');
      expect(label.style.whiteSpace).not.toBe('nowrap');
    }
    await typeInto(field, 'Test lost item');
    await press(buttons[2]!);
    await act(async () => { buttons[2]!.focus(); });
    const previousSize = document.documentElement.style.fontSize;
    try {
      document.documentElement.style.fontSize = '32px';
      expect(buttons[2]!.getAttribute('aria-pressed')).toBe('true');
      expect(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
      expect(document.activeElement).toBe(buttons[2]);
      expect(field.value).toBe('Test lost item');
    } finally {
      document.documentElement.style.fontSize = previousSize;
    }
  });
});
