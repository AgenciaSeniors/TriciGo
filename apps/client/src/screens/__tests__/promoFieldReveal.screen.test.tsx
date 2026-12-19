// ============================================================
// Opening "Código promocional" shows the whole field (TG-84).
//
// Seen on an iPhone 17 on 2026-12-18: the section opened at the end of the booking sheet's list and the
// field stayed half behind the fade and the fixed footer. The rider had to scroll to see where to type.
//
// jsdom has no layout: the test says where each view is, with the numbers of that phone. The footer is
// under the list, not over it, so all the screen has to know is where the list ends. With the note of an
// applied code (#1524) the footer is taller and the list ends higher.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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

/** Where the list starts on the screen, and where it ends with each footer. */
const LIST_TOP = 461;
const LIST_BOTTOM = { plain: 768, withCodeNote: 748 };
/** The list was scrolled this far when the rider tapped the section. */
const SCROLLED = 180;
/** The fade over the end of the list. */
const FADE = 20;

const text = (key: string) => tr(key, { ns: 'rider' });

interface Box { top: number; height: number }

let listBottom: number;
/** The opened section: the field and the space under it. */
let section: Box;
let scrollTo: ReturnType<typeof vi.fn>;

const field = () => document.querySelector<HTMLInputElement>(`input[placeholder="${text('ride.enter_code')}"]`);

function sheetList(): HTMLElement {
  const sheet = document.querySelector('[data-testid="booking-sheet"]');
  const list = Array.from(sheet?.querySelectorAll<HTMLElement>('*') ?? []).find((el) => 'getScrollResponder' in el);
  if (!list) throw new Error('The booking sheet has no list');
  return list;
}

/** Where `el` is on the screen. Only the list, its content and the opened section have a place. */
function boxOf(el: HTMLElement): Box {
  const content = el.closest('[data-testid="booking-sheet"]') ? sheetList().firstElementChild : null;
  if (!content) return { top: 0, height: 0 };
  if (el === content.parentElement) return { top: LIST_TOP, height: listBottom - LIST_TOP };
  if (el === content) return { top: LIST_TOP - SCROLLED, height: 700 };
  if (el.parentElement === content && el.contains(field())) return section;
  return { top: 0, height: 0 };
}

/** react-native-web answers each measure in a timer of its own, and there are two. */
const measured = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });

const toggle = () => press(getByText(text('ride.promo_code')));

async function openSheet() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText(text('ride.promo_code')));
  (sheetList() as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
}

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setPickup('El Capitolio', { latitude: 23.1357, longitude: -82.3666 });
  useRideStore.getState().setDropoff('23 y 12', { latitude: 23.1296, longitude: -82.4001 });
  useRideStore.getState().setFlowStep('selecting');

  scrollTo = vi.fn();
  listBottom = LIST_BOTTOM.plain;
  section = { top: 727, height: 52 };
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).top; });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return boxOf(this).height; });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('opening "Código promocional" in the booking sheet', { timeout: 30_000 }, () => {
  it.each([
    ['the footer of today', LIST_BOTTOM.plain, 211],
    ['a taller footer, with the note of an applied code', LIST_BOTTOM.withCodeNote, 231],
  ])('scrolls the list until the field is above %s', async (_footer, bottom, y) => {
    listBottom = bottom;
    await openSheet();
    expect(field()).toBeNull();
    await toggle();
    getField(text('ride.enter_code'));
    // What is under the end of the list, fade included, on top of what was scrolled already.
    expect(y).toBe(SCROLLED + section.top + section.height + FADE - bottom);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y, animated: true }));
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('does not move the list when the whole field is already in view', async () => {
    section = { top: 600, height: 52 };
    await openSheet();
    await toggle();
    await measured();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('keeps the field in view when the section is taller than the list', async () => {
    section = { top: 727, height: 400 };
    await openSheet();
    await toggle();
    // The section starts at the top of the list.
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: SCROLLED + section.top - LIST_TOP, animated: true }));
  });

  it('moves only when it opens: not while the rider types, nor when it closes', async () => {
    await openSheet();
    await toggle();
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(1));
    await typeInto(getField(text('ride.enter_code')), 'AMIGO10');
    await toggle();
    expect(field()).toBeNull();
    await measured();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // And again the next time.
    await toggle();
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
  });
});
