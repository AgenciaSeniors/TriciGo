// ============================================================
// Driver chat, seen at 360 wide (TG-471): a microphone that did nothing, quick
// replies cut at the bottom, and the header and the write bar floating with a
// grey strip on each side.
//
// jsdom does not lay out: these read the styles that caused each one. The
// result was looked at in Chromium (docs/qa/driver-chat).
// ============================================================

import type { ComponentProps } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { chatService } from '@tricigo/api';
import { getButton, getField, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import ChatScreen from '../../../app/chat/[rideId]';

// Screen puts its side margin with a class, which only NativeWind reads: the
// test reads what the chat asked for.
const screen = vi.hoisted(() => ({ padded: undefined as boolean | undefined }));
vi.mock('@tricigo/ui/Screen', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/ui/Screen')>();
  return {
    ...real,
    Screen: (props: ComponentProps<typeof real.Screen>) => {
      screen.padded = props.padded;
      return <real.Screen {...props} />;
    },
  };
});

const ME = { id: '11111111-1111-4111-8111-111111111473', phone: '+5350000473' };
const RIDE_ID = '33333333-3333-4333-8333-333333333473';
const css = (el: Element) => window.getComputedStyle(el);

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(0));
  backend.onPath('/rest/v1/ride_messages', (req) => restRowsResponse(req, [
    { id: 'row-1', ride_id: RIDE_ID, sender_id: 'rider', body: 'Estoy en la puerta', created_at: '2026-12-23T12:00:00Z', read_at: null },
  ]));
  vi.spyOn(chatService, 'subscribeToMessages').mockReturnValue({ unsubscribe: vi.fn() } as never);
  vi.spyOn(chatService, 'subscribeToTyping').mockReturnValue({ unsubscribe: vi.fn() } as never);
  useAuthStore.getState().setUser(ME as never);
  await backend.signIn(ME);
  setSearchParams({ rideId: RIDE_ID });
  await renderScreen(ChatScreen);
  await waitFor(() => expect(screenText()).toContain('Estoy en la puerta'));
});

const field = () => getField(tr('chat.input_placeholder', { ns: 'driver' }));

it('the write bar has the field and Send, and no button that does nothing', () => {
  const row = field().parentElement!;
  expect([...row.querySelectorAll('[role="button"]')].map((b) => b.getAttribute('aria-label'))).toEqual(['Enviar mensaje']);
  expect(document.querySelector('[data-icon*="mic"]')).toBeNull();
});

it('a quick reply is 44 high to touch, and its row measures what the replies ask', () => {
  const chip = getButton(tr('chat.quick_arriving', { ns: 'driver' }));
  expect(css(chip).minHeight).toBe('44px');
  expect(css(chip).justifyContent).toBe('center');
  for (let el = chip.parentElement!; el.contains(chip) && !el.contains(field()); el = el.parentElement!) {
    expect(['', 'none']).toContain(css(el).maxHeight);
    expect(css(el).height).not.toMatch(/px/);
  }
  // Without these the horizontal list shares the height with the messages.
  const list = chip.parentElement!.parentElement!;
  expect(css(list).flexGrow).toBe('0');
  expect(css(list).flexShrink).toBe('0');
});

it('the header and the write bar reach both sides, and the messages keep their margin', () => {
  expect(screen.padded).toBe(false);
  const message = [...document.querySelectorAll<HTMLElement>('div')].filter((el) => el.textContent === 'Estoy en la puerta').at(-1)!;
  let margin = 0;
  for (let el: HTMLElement | null = message.parentElement; el; el = el.parentElement) margin = Math.max(margin, parseFloat(css(el).paddingLeft) || 0);
  expect(margin).toBeGreaterThanOrEqual(12);
});
