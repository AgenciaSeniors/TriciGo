// ============================================================
// La Parada (TG-38): the passenger chooses who answers, once, and that one is on the screen. What they
// answer is assistant.screen.test.tsx.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { act } from 'react';
import * as RN from 'react-native';
import { AccessibilityInfo, Keyboard, Linking } from 'react-native';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import type { RiderAssistantCharacter, User } from '@tricigo/types';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { audioPlayers } from '@tricigo/screen-test/expo-audio';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { blurScreens, refocusScreens } from '@tricigo/screen-test/expo-router';
import { BODY_RATIO, CharacterStage, SHEET_OVER } from '@tricigo/ui/character';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { CAST, type RiderCast } from '@/components/assistant/looks';
import AssistantRoute from '../../../app/profile/assistant';
import HelpScreen from '../../../app/profile/help';

// Their voices are not recorded yet: here three of them are, to see what happens when they arrive.
vi.mock('@/components/assistant/looks', async (original) => {
  const real = await original<{ CAST: RiderCast }>();
  const recordings = Object.fromEntries(['nena', 'yoel', 'keyla'].map((id) => [id, { source: { uri: `voz-${id}.mp3` }, words: [`¡Hola! Soy ${id}.`, 'Cuéntame.'], second: 2, mouths: 'AAXAXAAA' }]));
  return { ...real, CAST: { ...real.CAST, recordings } };
});

const tr = (key: string, options: Record<string, unknown> = {}) => text(`assistant.${key}`, { ns: 'rider', ...options });
const RIDER = { id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Marta Ruiz' } as User;
const mine = (changes: object = {}) => ({ available: true, reason: null, limit: 20, remaining: 18, firstName: 'Marta', conversation: null, ...changes });

let backend: FakeSupabase;
let open: object;
let answer: object;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });
const questions = () => backend.calls('driver-assistant').map((request) => request.body as Record<string, unknown>);
const ask = async (question: string) => {
  await typeInto(getField(tr('field')), question);
  await press(getButton(tr('send')));
};
const listen = (name: string) => queryAllButtons(tr('voice_play', { name }));
const show = () => renderScreen(AssistantRoute);
async function choose(character: RiderAssistantCharacter) {
  await see('assistant-talk');
  await press(byId(`assistant-face-${character}`)!);
  await press(byId('assistant-talk')!);
  await see('assistant-greeting');
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  AccessibilityInfo.announceForAccessibility = vi.fn();
  open = mine();
  answer = { text: 'Se paga en efectivo.', mood: 'normal', facts: [], source: null, action: null };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => json(open));
  backend.onFunction('driver-assistant', () => json({ status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 17, answer }));
  await backend.signIn(RIDER);
  useAuthStore.getState().setUser(RIDER);
});

afterEach(resetMotionForTests);

describe('choosing', () => {
  it('the first time the four are there, each one with what they say, and it is said that they are not people', async () => {
    await show();
    await see('assistant-talk');
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(4);
    expect(screenText()).toContain(tr('picker_note'));
    for (const [id, name] of [['nena', 'Nena'], ['yoel', 'Yoel'], ['keyla', 'Keyla'], ['chago', 'Chago']] as const) {
      await press(byId(`assistant-face-${id}`)!);
      expect(byId(`assistant-face-${id}`)!.getAttribute('aria-checked')).toBe('true');
      expect(screenText()).toContain(tr(`line_${id}`));
      getButton(tr('talk_to', { name }));
    }
    // Whoever opens it in danger does not have to choose anybody first.
    vi.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await press(getButton(tr('emergency')));
    expect(Linking.openURL).toHaveBeenCalledWith('tel:106');
    // Nothing was asked, and the way back is the one of any screen.
    expect(questions()).toEqual([]);
    await press(getButton(text('common:back')));
    expect(router.back).toHaveBeenCalledTimes(1);
  });
  it('who was chosen answers, and stays for the next day', async () => {
    const screen = await show();
    await choose('keyla');
    expect(byId('assistant-greeting')!.textContent).toBe(tr('hello_keyla', { name: 'Marta' }));
    expect(byId('assistant-stage')!.getAttribute('aria-label')).toContain('Keyla');
    // What the app sees and keeps is said before the first question.
    expect(screenText()).toContain(tr('note'));
    await ask('¿Cómo pago?');
    await waitFor(() => expect(screenText()).toContain('Se paga en efectivo.'));
    expect(questions()[0]).toMatchObject({ audience: 'rider', character: 'keyla', text: '¿Cómo pago?' });
    await screen.unmount();
    await show();
    await see('assistant-greeting');
    expect(byId('assistant-talk')).toBeNull();
    expect(byId('assistant-stage')!.getAttribute('aria-label')).toContain('Keyla');
  });
  it('can be changed, and going back without choosing changes nothing', async () => {
    await show();
    await choose('yoel');
    await press(byId('assistant-change')!);
    expect(byId('assistant-face-yoel')!.getAttribute('aria-checked')).toBe('true');
    await press(byId('assistant-face-nena')!);
    await press(getButton(text('common:back')));
    expect(byId('assistant-stage')!.getAttribute('aria-label')).toContain('Yoel');
    await press(byId('assistant-change')!);
    await choose('nena');
    expect(byId('assistant-stage')!.getAttribute('aria-label')).toContain('Nena');
    await ask('¿Cómo pago?');
    await waitFor(() => expect(questions()[0]).toMatchObject({ character: 'nena' }));
  });
  it('is of each account', async () => {
    const screen = await show();
    await choose('chago');
    await screen.unmount();
    const other = { ...RIDER, id: '33333333-3333-4333-8333-333333333333' } as User;
    await backend.signIn(other);
    useAuthStore.getState().setUser(other);
    await show();
    await see('assistant-talk');
  });
  it('what was kept and is not one of the four is nobody', async () => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'pancho');
    await show();
    await see('assistant-talk');
  });
});

describe('the conversation', () => {
  const said = { id: 't-0', question: '¿Cuánto me queda?', answer: { text: 'Te quedan 900.', mood: 'normal', facts: [], source: null, action: null } };
  it('of the same one goes on', async () => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    open = mine({ conversation: { id: 'c-0', character: 'nena', turns: [said] } });
    await show();
    await waitFor(() => getButton(tr('earlier_show')));
    await ask('¿Y ayer?');
    await waitFor(() => expect(questions()[0]).toMatchObject({ conversation_id: 'c-0' }));
  });
  it.each(['yoel', 'tricigo'])('what %s said is not theirs', async (character) => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    open = mine({ conversation: { id: 'c-0', character, turns: [said] } });
    await show();
    await see('assistant-greeting');
    expect(queryAllButtons(tr('earlier_show'))).toEqual([]);
    await ask('¿Y ayer?');
    await waitFor(() => expect(questions()).toHaveLength(1));
    expect(questions()[0]).toMatchObject({ conversation_id: null });
  });
  it('they think while they look, with their own words, and have the face of the answer', async () => {
    let reply!: () => void;
    backend.onFunction('driver-assistant', () => new Promise((resolve) => { reply = () => resolve(json({ status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 17, answer })); }));
    answer = { ...answer, mood: 'serious' };
    await show();
    await choose('chago');
    await ask('¿Cómo pago?');
    expect((await see('assistant-waiting')).textContent).toBe(tr('wait_chago'));
    expect(byId('assistant-pose-think')).not.toBeNull();
    await act(async () => { reply(); });
    await see('assistant-answer');
    expect(byId('assistant-pose-serious')).not.toBeNull();
  });
  it('the keyboard hides the picture, not the conversation', async () => {
    const handlers = new Map<string, () => void>();
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => { handlers.set(name, handler); return { remove: () => {} }; }) as never);
    await show();
    await choose('nena');
    const room = () => byId('assistant-stage')!.parentElement!.style.height;
    expect(room()).not.toBe('0px');
    await act(async () => { handlers.get('keyboardDidShow')!(); });
    expect(room()).toBe('0px');
    expect(byId('assistant-greeting')).not.toBeNull();
    // Nobody changes in the middle of a question, and the name is next to the way back.
    expect(byId('assistant-change')).toBeNull();
    await act(async () => { handlers.get('keyboardDidHide')!(); });
    expect(byId('assistant-change')).not.toBeNull();
  });
});

describe('somebody in danger', () => {
  it('finds nobody smiling, and nothing sounds; the police is there before the answer', async () => {
    backend.onFunction('driver-assistant', () => new Promise(() => {}));
    await show();
    await choose('yoel');
    await waitFor(() => expect(audioPlayers()).toHaveLength(1));
    await ask('El conductor me está amenazando');
    expect((await see('assistant-waiting')).textContent).toBe(tr('waiting'));
    expect(byId('assistant-pose-serious')).not.toBeNull();
    expect(byId('assistant-police')).not.toBeNull();
    expect(audioPlayers().every((player) => player.removed)).toBe(true);
    expect(listen('Yoel')).toEqual([]);
  });
});

describe('the voice', () => {
  const sound = (status: Parameters<ReturnType<typeof audioPlayers>[number]['tell']>[0]) => act(async () => { audioPlayers()[audioPlayers().length - 1]!.tell(status); });
  it('sounds once, when they are chosen, and afterwards there is a button', async () => {
    const screen = await show();
    await choose('nena');
    await waitFor(() => expect(audioPlayers()).toHaveLength(1));
    expect(audioPlayers()[0]!.source).toEqual({ uri: 'voz-nena.mp3' });
    await sound({ playing: true, currentTime: 0.1 });
    expect(byId('assistant-voice-text')!.textContent).toBe('¡Hola! Soy nena.');
    await press(getButton(tr('voice_stop')));
    expect(byId('assistant-voice-text')).toBeNull();
    await screen.unmount();
    await show();
    await waitFor(() => expect(listen('Nena')).toHaveLength(1));
    expect(audioPlayers()).toHaveLength(1);
  });
  it('who is not recorded yet says nothing, and has no button', async () => {
    await show();
    await choose('chago');
    await waitFor(() => getButton(tr('ask_price')));
    expect(audioPlayers()).toHaveLength(0);
    expect(listen('Chago')).toEqual([]);
  });
  it('without knowing whether it is open there is no greeting to say', async () => {
    backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => { throw new TypeError('Network request failed'); });
    await show();
    await choose('nena');
    await waitFor(() => expect(screenText()).toContain(tr('unreachable')));
    expect(audioPlayers()).toHaveLength(0);
    // Nor later, when it answers: they are reading by then. The button is there.
    backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => json(open));
    await press(getButton(tr('try_again')));
    await waitFor(() => expect(listen('Nena')).toHaveLength(1));
    expect(audioPlayers()).toHaveLength(0);
  });
  it.each(['away', 'with another screen on top'])('who is %s when the account arrives hears nothing, and neither when they come back', async (where) => {
    let arrive = (_value: Response) => {};
    backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => new Promise<Response>((resolve) => { arrive = resolve; }));
    await show();
    await see('assistant-talk');
    await press(byId('assistant-face-nena')!);
    await press(byId('assistant-talk')!);
    await see('assistant-stage');
    const eye = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(where === 'away' ? 'hidden' : 'visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); if (where !== 'away') blurScreens(); });
    await act(async () => { arrive(json(open)); });
    await see('assistant-greeting');
    expect(audioPlayers()).toHaveLength(0);
    eye.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(listen('Nena')).toHaveLength(1));
    expect(audioPlayers()).toHaveLength(0);
    eye.mockRestore();
  });
  it('nobody speaks aloud in the car of somebody else', async () => {
    useRideStore.setState({ activeRide: { id: 'r-1', status: 'in_progress' } as never });
    await show();
    await choose('nena');
    await waitFor(() => getButton(tr('ask_price')));
    expect(audioPlayers()).toHaveLength(0);
    expect(listen('Nena')).toEqual([]);
    await act(async () => useRideStore.setState({ activeRide: null }));
  });
  it('closed and open again is not somebody who has just been chosen', async () => {
    await show();
    await choose('nena');
    await waitFor(() => expect(audioPlayers()).toHaveLength(1));
    open = { available: false, reason: 'month_cap' };
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).toContain(tr('closed_title')));
    open = mine();
    await act(async () => refocusScreens());
    await waitFor(() => expect(listen('Nena')).toHaveLength(1));
    expect(audioPlayers()).toHaveLength(1);
  });
  it('the face is not drawn while nobody sees it', async () => {
    // As the app starts. Until it knows the phone, nothing moves: that is how every other test here runs.
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
    await act(async () => { startMotion(); });
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    const running = new Set<unknown>();
    const [set, clear] = [globalThis.setInterval, globalThis.clearInterval];
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms?: number) => { const id = set(run, ms); if (ms && ms < 500) running.add(id); return id; }) as never);
    vi.spyOn(globalThis, 'clearInterval').mockImplementation(((id: never) => { running.delete(id); clear(id); }) as never);
    await show();
    await waitFor(() => { expect(byId('assistant-pose-talk')).not.toBeNull(); expect(running.size).toBe(1); }, 6000);
    await act(async () => blurScreens());
    expect(running.size).toBe(0);
    await act(async () => refocusScreens());
    expect(running.size).toBe(1);
  });
});

describe('the pictures', () => {
  /** Width and height of a picture of the repository: the header of a WebP. */
  const size = (source: unknown) => {
    const file = readFileSync(`assets/assistant/${basename((source as { uri: string }).uri)}`);
    if (file.toString('latin1', 12, 16) === 'VP8X') return [file.readUIntLE(24, 3) + 1, file.readUIntLE(27, 3) + 1] as const;
    return [file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff] as const;
  };
  it.each(['nena', 'yoel', 'keyla', 'chago'] as const)('of %s: the mouths and the eyes are of the size of their place', (id) => {
    const { pictures, mouth, eyes, arriveRatio } = CAST.looks[id];
    const body = size(pictures.talk);
    for (const pose of [pictures.think, pictures.glad, pictures.serious]) expect(size(pose)).toEqual(body);
    for (const [patch, [, , width, height]] of [...pictures.mouths.map((source) => [source, mouth] as const), [pictures.eyes, eyes] as const]) {
      const [w, h] = size(patch);
      expect(Math.abs(w - width * body[0])).toBeLessThan(1);
      expect(Math.abs(h - height * body[1])).toBeLessThan(1);
    }
    const [w, h] = size(pictures.arrive);
    expect(w / h).toBeCloseTo(arriveRatio, 2);
    expect(size(pictures.city)[0]).toBeGreaterThan(0);
    expect(size(pictures.face)).toEqual([240, 240]);
  });
  it.each(['nena', 'yoel', 'keyla', 'chago'] as const)('%s gets smaller when the letters are big, so the sheet does not hide the mouth', async (id) => {
    const window = vi.spyOn(RN, 'useWindowDimensions');
    for (const [width, height] of [[320, 185], [360, 208], [320, 150], [360, 288], [412, 330]] as const) {
      window.mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
      const screen = await renderScreen(() => <CharacterStage look={CAST.looks[id]} mode="talk" height={height} label={id} colors={{ paper: '#fff', ink: '#000' }} />);
      const { top, width: body } = byId('assistant-pose-talk')!.style;
      await screen.unmount();
      const [, mouth, , lips] = CAST.looks[id].mouth;
      expect(parseFloat(top) + ((mouth + lips) * parseFloat(body)) / BODY_RATIO).toBeLessThan(height - SHEET_OVER);
    }
    window.mockRestore();
  });
  it('of the street: nobody stands on the place of another, nor out of the picture', () => {
    const [w, h] = size(CAST.street.source);
    expect(w / h).toBe(CAST.street.ratio);
    const spots = Object.values(CAST.looks).map(({ spot }) => spot).sort(([a], [b]) => a - b);
    spots.forEach(([left, width], index) => expect(left + width).toBeLessThanOrEqual(spots[index + 1]?.[0] ?? 1));
  });
});

describe('the arrival', () => {
  it('is forwards: all of them look to the right, so they come in from the left', async () => {
    const phone = vi.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 360, height: 740, scale: 2, fontScale: 1 });
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
    await act(async () => { startMotion(); });
    await renderScreen(() => <CharacterStage look={CAST.looks.yoel} mode="arrive" height={318} label="Yoel" colors={{ paper: '#fff', ink: '#000' }} />);
    const at = () => {
      const picture = Array.from(document.querySelectorAll<HTMLElement>('[style*="translateX"]')).find((element) => element.querySelector('img[src*="yoel-llega"]'));
      return parseFloat(/translateX\((-?[\d.]+)px\)/.exec(picture!.style.transform)![1]!);
    };
    const start = at();
    expect(start).toBeLessThan(0);
    await waitFor(() => expect(at()).toBeGreaterThan(start));
    await waitFor(() => expect(Math.abs(at())).toBe(0), 6000);
    phone.mockRestore();
  });
});

describe('with no way to answer', () => {
  it('nobody is on the screen when it is closed: a person is', async () => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    open = { available: false, reason: 'month_cap' };
    await show();
    await waitFor(() => expect(screenText()).toContain(tr('closed_title')));
    getButton(tr('go_person'));
    expect(byId('assistant-stage')).toBeNull();
  });
});

describe('in Help', () => {
  it('the door has the picture of the four', async () => {
    await renderScreen(HelpScreen);
    await press(await waitFor(() => getButton(new RegExp(tr('entry_title')))));
    expect(router.push).toHaveBeenCalledWith('/profile/assistant');
    expect(byId('assistant-street')).not.toBeNull();
  });
});

describe('with big letters and in every language', () => {
  it('the picture gives way to the words', async () => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    const size = vi.spyOn(RN, 'useWindowDimensions');
    const heightAt = async (fontScale: number) => {
      size.mockReturnValue({ width: 360, height: 740, scale: 2, fontScale });
      const screen = await show();
      const height = parseFloat((await see('assistant-stage')).style.height);
      await screen.unmount();
      return height;
    };
    expect(await heightAt(1)).toBeGreaterThan(250);
    expect(await heightAt(2)).toBeLessThan(200);
    size.mockRestore();
  });
  it('the name is never broken in two: "Cambiar" goes down a line', async () => {
    await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'nena');
    await show();
    const change = await see('assistant-change');
    expect(getComputedStyle(change.parentElement!).flexWrap).toBe('wrap');
    // On a phone a row does not wrap when the only child that grows can shrink too. In a browser it does.
    const { flexGrow, flexShrink } = getComputedStyle(change.previousElementSibling!);
    expect([flexGrow, flexShrink]).toEqual(['1', '0']);
  });
  it.each(['en', 'pt'])('%s: everything is said in it, and nothing sounds in Spanish', async (language) => {
    await i18n.changeLanguage(language);
    const t = i18n.getFixedT(language, 'rider');
    await show();
    await see('assistant-talk');
    expect(screenText()).toContain(t('assistant.line_nena'));
    await choose('nena');
    expect(byId('assistant-greeting')!.textContent).toBe(t('assistant.hello_nena', { name: 'Marta' }));
    await waitFor(() => getButton(t('assistant.ask_price')));
    expect(audioPlayers()).toHaveLength(0);
    expect(screenText()).not.toMatch(/¿|¡/);
  });
});
