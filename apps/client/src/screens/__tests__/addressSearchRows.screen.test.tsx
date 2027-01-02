// ============================================================
// The rows of the address search with large text and in the dark theme. jsdom
// has no layout and react-native-web ignores className, so this reads what each
// row asks React Native for, and compiles its classes with the app's Tailwind.
// ============================================================

import { createRequire } from 'node:module';
import { createElement, forwardRef, type ComponentType } from 'react';
import type { TextProps } from 'react-native';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Location from 'expo-location';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { clearPoiCaches } from '@tricigo/utils';
import { getByText, getField, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { setThemeMode } from '@/stores/theme.store';
import { contrast } from './colour';

const { setFakeLocation } = Location as unknown as { setFakeLocation(latitude: number, longitude: number): void };
const drawn = vi.hoisted(() => ({ texts: new Map<string, TextProps & { className?: string }>(), classes: new Set<string>() }));

vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const record = (Component: unknown) => forwardRef<unknown, TextProps & { className?: string }>((props, ref) => {
    for (const name of (props.className ?? '').split(/\s+/)) if (name) drawn.classes.add(name);
    if (typeof props.children === 'string') drawn.texts.set(props.children, props);
    return createElement(Component as ComponentType<Record<string, unknown>>, { ...props, ref });
  });
  return { ...rn, Text: record(rn.Text), View: record(rn.View), Pressable: record(rn.Pressable) };
});

const config = createRequire(import.meta.url)('../../../tailwind.config.js') as Config;

/** The colour the phone paints for a class, as "rgb(r, g, b)"; null when Tailwind makes none. */
async function painted(name: string): Promise<string | null> {
  const { css } = await postcss([tailwindcss({ ...config, content: [{ raw: name, extension: 'html' }] })])
    .process('@tailwind utilities;', { from: undefined });
  const [, r, g, b] = /rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(css) ?? [];
  return b === undefined ? null : `rgb(${r}, ${g}, ${b})`;
}

afterEach(() => setThemeMode('system'));

let backend: FakeSupabase;
beforeEach(async () => {
  drawn.texts.clear();
  drawn.classes.clear();
  setFakeLocation(23.1352, -82.3597);
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'cache', data: [
    { source: 'google', place_name: 'El Patio', address: 'San Ignacio #54', latitude: 23.141, longitude: -82.352, matchedCategory: 'restaurant' },
    { source: 'google', place_name: 'Patio Colonial', address: 'Calle 17 #1159', latitude: 23.126, longitude: -82.404, matchedCategory: 'restaurant' },
  ] }));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});

async function search() {
  await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, recentAddresses: [] });
  await typeInto(getField('Buscar dirección...'), 'patio');
  await waitFor(() => getByText('Patio Colonial'), 8000);
}

describe('a search row', () => {
  it('keeps the size of its emoji with large text, as every other icon', async () => {
    await search();
    const icons = [...drawn.texts].filter(([text]) => /^\p{Extended_Pictographic}/u.test(text));
    expect(icons.length).toBeGreaterThan(0);
    // It has a 22 dp column: at 200 % the glyph was 40 dp and covered the name.
    for (const [, props] of icons) expect(props.allowFontScaling).toBe(false);
    expect(drawn.texts.get('Patio Colonial')?.allowFontScaling).not.toBe(false);
  });

  it("sits on the app's dark surfaces, not on greys of another palette", async () => {
    await search();
    const surfaces = [...drawn.classes].filter((name) => /^dark:(bg|border)-/.test(name));
    expect(surfaces.length).toBeGreaterThan(2);
    for (const name of surfaces) {
      expect(name).toMatch(/^dark:(bg|border)-cuban-dark-/);
      expect(await painted(name.replace('dark:', '')), name).not.toBeNull();
    }
  });

  it.each(['light', 'dark'] as const)('gives the provider its credit in a readable grey in %s', async (mode) => {
    setThemeMode(mode);
    await search();
    const classes = (drawn.texts.get('Powered by Google')?.className ?? '').split(/\s+/);
    const grey = await painted(classes.find((name) => /^text-neutral-/.test(name))!);
    expect(contrast(grey!, (mode === 'dark' ? cubanDark : cubanLight).bg.elev1)).toBeGreaterThanOrEqual(4.5);
  });
});
