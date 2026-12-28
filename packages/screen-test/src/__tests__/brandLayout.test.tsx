// TG-104 R1-04: sideMargin has to report what a phone draws. NativeWind compiles
// a spacing class with its inlineRem (14 pt in both apps), so `px-5` is 17.5 pt,
// not 20. And a style from StyleSheet.create reaches the DOM as a class of its own,
// not as an inline style. Each case is checked against NativeWind's own compiler.
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { cssToReactNativeRuntime } from 'react-native-css-interop/dist/css-to-rn';
import * as RN from 'react-native';
import { renderScreen } from '../dom';
import { recordClassNames, sideMargin, classSpacingLeft, headerTop } from '../brandLayout';

const { View, Text, StyleSheet, Pressable } = recordClassNames(RN as unknown as Record<string, unknown>) as unknown as typeof RN;

// The rider app's Tailwind config, loaded as Metro and NativeWind load it.
const appConfig = createRequire(import.meta.url)('../../../../apps/client/tailwind.config.js') as Config;

/** What NativeWind gives a class on the phone: its paddingLeft and marginLeft (pt). */
async function compiled(cls: string): Promise<{ padding: number; margin: number }> {
  const config = { ...appConfig, content: [{ raw: cls, extension: 'html' }] };
  const { css } = await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined });
  // inlineRem 14 is NativeWind's default (nativewind/dist/metro withNativeWind), and
  // both apps' metro.config.js call withNativeWind without changing it.
  const rules = cssToReactNativeRuntime(css, { inlineRem: 14 }).rules ?? {};
  // Each declaration list is an array of style objects: [[{ paddingLeft: 17.5, … }]].
  const decl: Record<string, unknown> = Object.assign({}, ...((rules[cls]?.n?.[0]?.d ?? []) as unknown[])
    .flat().filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null && !Array.isArray(d)));
  const pick = (...keys: string[]) => {
    for (const k of keys) if (typeof decl[k] === 'number') return decl[k] as number;
    return 0;
  };
  return {
    padding: pick('paddingLeft', 'paddingStart', 'paddingHorizontal', 'padding'),
    margin: pick('marginLeft', 'marginStart', 'marginHorizontal', 'margin'),
  };
}

describe('classSpacingLeft matches NativeWind', () => {
  it.each(['px-4', 'px-5', 'pl-3', 'p-2', 'px-[20px]', 'ml-2', 'mx-4', 'm-1', 'px-0.5', 'px-px'])('%s', async (cls) => {
    const real = await compiled(cls);
    expect(classSpacingLeft(cls)).toEqual(real);
  }, 30_000);

  it('px-5 is 17.5 pt on the phone, not 20', async () => {
    expect((await compiled('px-5')).padding).toBe(17.5);
  }, 30_000);
});

describe('sideMargin', () => {
  const styles = StyleSheet.create({ gutter: { paddingHorizontal: 20 }, push: { marginLeft: 6 } });

  it('reads px-4 and px-5 at the 14 pt rem', async () => {
    await renderScreen(() => (
      <View className="px-4"><View className="px-5"><Text>here</Text></View></View>
    ));
    expect(sideMargin(textEl('here'))).toBe(31.5);
  });

  it('counts padding from StyleSheet.create', async () => {
    await renderScreen(() => <View style={styles.gutter}><View style={styles.push}><Text>here</Text></View></View>);
    expect(sideMargin(textEl('here'))).toBe(26);
  });

  it('an inline style beats the class on the same view', async () => {
    await renderScreen(() => <View className="px-5" style={{ paddingHorizontal: 20 }}><Text>here</Text></View>);
    expect(sideMargin(textEl('here'))).toBe(20);
  });

  it('an inline 0 also beats the class', async () => {
    await renderScreen(() => <View className="px-5" style={{ paddingLeft: 0 }}><Text>here</Text></View>);
    expect(sideMargin(textEl('here'))).toBe(0);
  });

  it('pl- wins over px- wins over p-, as in the compiled stylesheet', async () => {
    await renderScreen(() => <View className="p-2 pl-1 px-4"><Text>here</Text></View>);
    expect(sideMargin(textEl('here'))).toBe(3.5);
  });
});

describe('headerTop', () => {
  const back = (
    <View style={{ flexDirection: 'row' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver"><Text>←</Text></Pressable>
      <Text>Title</Text>
    </View>
  );

  it('adds pt- at the 14 pt rem, inline paddings and margins above the header line', async () => {
    await renderScreen(() => (
      <View style={{ paddingTop: 47 }}><View className="pt-4"><View style={{ marginTop: 3 }}>{back}</View></View></View>
    ));
    expect(headerTop()).toBe(64);
  });

  it('pt- wins over py-, and an inline paddingTop over both', async () => {
    await renderScreen(() => <View className="py-2 pt-4"><View className="pt-4" style={{ paddingTop: 8 }}>{back}</View></View>);
    expect(headerTop()).toBe(22);
  });

  it('refuses to read a header with something drawn above it', async () => {
    await renderScreen(() => <View><Text>Above</Text>{back}</View>);
    expect(() => headerTop()).toThrow(/above the header/);
  });
});

function textEl(text: string): HTMLElement {
  const el = Array.from(document.querySelectorAll<HTMLElement>('div, span'))
    .find((e) => e.textContent === text && e.children.length === 0);
  if (!el) throw new Error(`no "${text}"`);
  return el;
}

vi.setConfig({ testTimeout: 30_000 });
