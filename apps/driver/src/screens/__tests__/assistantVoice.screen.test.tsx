// ============================================================
// The spoken greeting of La Piquera (TG-38): it sounds by itself once, when the driver chooses somebody,
// and never over serious news, a screen reader, an offer or another language. What is said is written.
// ============================================================
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as RN from 'react-native';
import { AccessibilityInfo, Keyboard } from 'react-native';
import { i18n } from '@tricigo/i18n';
import type { AssistantApproval, AssistantCharacter } from '@tricigo/types';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { audioPlayers } from '@tricigo/screen-test/expo-audio';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { BODY_RATIO } from '@tricigo/ui/character';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

import AssistantRoute from '../../../app/assistant';
import { CharacterStage } from '@/components/assistant/CharacterStage';
import { LOOKS } from '@/components/assistant/looks';
import { VOICES } from '@/components/assistant/voices';
import { useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';

const tr = (key: string, options: Record<string, unknown> = {}) => text(key, { ns: 'driver', ...options });
const USER = '11111111-1111-4111-8111-111111111111';
const APPROVED: AssistantApproval = {
  status: 'approved', reason: null, submittedAt: null, vehicle: { type: 'moto', review: 'approved', reason: null }, missing: [], inReview: [],
  rejected: {}, lastRequestHoursAgo: null, canRequestReview: false,
};
/** Somebody with nothing in the way: the news is good. */
const mine = (approval: object = {}) => ({
  available: true, reason: null, limit: 20, remaining: 12, firstName: 'Eduardo', approval: { ...APPROVED, ...approval }, conversation: null,
  balance: { balanceTriciCoin: 900, commissionPercent: 15, commissionTriciCoin: 117, sufficient: true, frozen: false },
  trips: { online: true, requestsLast24h: 3, rides: [], blockers: [], warnings: [] }, reputation: { pauseMinutesLeft: 0 },
});

let backend: FakeSupabase;
let facts: object;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });
const sound = (status: Parameters<ReturnType<typeof audioPlayers>[number]['tell']>[0]) => act(async () => { audioPlayers()[audioPlayers().length - 1]!.tell(status); });
const silent = () => { expect(audioPlayers().every((player) => player.removed)).toBe(true); expect(byId('assistant-voice-text')).toBeNull(); };

const street = () => renderScreen(AssistantRoute);
async function choose(character: AssistantCharacter = 'pancho') {
  await see('assistant-talk');
  await press(byId(`assistant-face-${character}`)!);
  await press(byId('assistant-talk')!);
  await see('assistant-greeting');
}
/** Chosen, and it sounds. */
async function speaking(character: AssistantCharacter = 'pancho') {
  const screen = await street();
  await choose(character);
  await waitFor(() => expect(audioPlayers()).toHaveLength(1));
  await sound({ playing: true, currentTime: 0.1 });
  expect(byId('assistant-voice-text')!.textContent).toBe(VOICES[character].words[0]);
  return screen;
}

beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  AccessibilityInfo.announceForAccessibility = vi.fn();
  useAssistantStore.setState({ userId: null, character: undefined, open: false });
  useDriverRideStore.setState({ activeTrip: null, incomingRequests: [] });
  facts = mine();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(facts));
  backend.onFunction('driver-assistant', () => json({
    status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 11, answer: { text: 'Todo está bien.', mood: 'normal', facts: [], source: null, action: null },
  }));
  useAuthStore.setState({ user: { id: USER, full_name: 'Eduardo' } as never, isAuthenticated: true });
});

describe('by itself', () => {
  it('sounds once, when the driver chooses somebody, with its words on the picture', async () => {
    const screen = await speaking('rafa');
    expect(audioPlayers()[0]!.source).toBe(VOICES.rafa.source);
    // Good news are told with a smile, but it is the other picture that has a mouth to move.
    expect(byId('assistant-pose-talk')).not.toBeNull();
    // The greeting with the name and the news of the account stays.
    expect(byId('assistant-greeting')!.textContent).toMatch(/^Buenas, Eduardo\./);
    await sound({ didJustFinish: true });
    silent();
    await screen.unmount();
    // The day after it opens with Rafa, who does not say it again.
    await street();
    await see('assistant-greeting');
    getButton(tr('assistant.voice_play', { name: 'Rafa' }));
    expect(audioPlayers()).toHaveLength(1);
  });
  it('and again for another one', async () => {
    await speaking('pancho');
    await press(byId('assistant-change')!);
    silent();
    // Going back without choosing anybody is not choosing.
    await press(getButton(text('common:back')));
    getButton(tr('assistant.voice_play', { name: 'Pancho' }));
    expect(audioPlayers()).toHaveLength(1);
    await press(byId('assistant-change')!);
    await choose('mariela');
    await waitFor(() => expect(audioPlayers()).toHaveLength(2));
    expect(audioPlayers()[1]!.source).toBe(VOICES.mariela.source);
  });
  it.each([
    ['rejected', { status: 'rejected', reason: 'La foto no coincide' }], ['suspended', { status: 'suspended', reason: 'Quejas' }],
    ['with a document rejected', { rejected: { national_id: 'Borrosa' } }],
  ])('never to who is %s, and there is no button either', async (_name, approval) => {
    facts = mine(approval);
    await street();
    await choose();
    expect(queryAllButtons(tr('assistant.voice_play', { name: 'Pancho' }))).toEqual([]);
    expect(audioPlayers()).toHaveLength(0);
  });
  it('not over a screen reader, which can still ask for it', async () => {
    vi.mocked(AccessibilityInfo.isScreenReaderEnabled).mockResolvedValue(true);
    await street();
    await choose();
    const button = await waitFor(() => getButton(tr('assistant.voice_play', { name: 'Pancho' })));
    expect(audioPlayers()).toHaveLength(0);
    await press(button);
    expect(audioPlayers()).toHaveLength(1);
  });
  it.each(['en', 'pt'])('nothing in %s: there is no recording', async (language) => {
    await i18n.changeLanguage(language);
    await street();
    await choose();
    await see('assistant-field');
    expect(audioPlayers()).toHaveLength(0);
    expect(queryAllButtons(/Pancho$/).filter((button) => /Escuchar|Listen|Ouvir/.test(button.getAttribute('aria-label') ?? ''))).toEqual([]);
  });
  it('waits for the news: nobody jokes before knowing', async () => {
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => { throw new TypeError('Network request failed'); });
    await street();
    await choose();
    await see('assistant-reload');
    expect(audioPlayers()).toHaveLength(0);
    facts = mine({ status: 'suspended' });
    backend.onPath('/rest/v1/rpc/get_my_assistant', () => json(facts));
    await press(byId('assistant-reload')!);
    await waitFor(() => expect(byId('assistant-reload')).toBeNull());
    expect(audioPlayers()).toHaveLength(0);
  });
  it('not with an offer on the way', async () => {
    useDriverRideStore.setState({ incomingRequests: [{ id: 'r-1' }] as never });
    await street();
    await choose();
    await see('assistant-field');
    await act(async () => { useDriverRideStore.setState({ incomingRequests: [] }); });
    expect(audioPlayers()).toHaveLength(0);
    // The offer is over: it can be asked for.
    getButton(tr('assistant.voice_play', { name: 'Pancho' }));
  });
});

describe('the button', () => {
  it('says it, and stops it', async () => {
    await AsyncStorage.setItem(`@tricigo/assistant_character:${USER}`, 'yani');
    await street();
    await press(await waitFor(() => getButton(tr('assistant.voice_play', { name: 'Yani' }))));
    await sound({ playing: true, currentTime: 0.1 });
    expect(byId('assistant-voice-text')!.textContent).toBe(VOICES.yani.words[0]);
    await press(getButton(tr('assistant.voice_stop')));
    silent();
    getButton(tr('assistant.voice_play', { name: 'Yani' }));
  });
});

describe('it is quiet at once', () => {
  it('with a question, and the answer has no button for it', async () => {
    await speaking();
    await typeInto(getField(/^Tu pregunta para/), '¿Por qué no me llegan viajes?');
    await press(byId('assistant-send')!);
    silent();
    await see('assistant-answer');
    expect(queryAllButtons(tr('assistant.voice_play', { name: 'Pancho' }))).toEqual([]);
  });
  it('when the driver starts to write', async () => {
    const handlers = new Map<string, () => void>();
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: () => void) => { handlers.set(name, handler); return { remove: () => {} }; }) as never);
    await speaking();
    await act(async () => { handlers.get('keyboardDidShow')!(); });
    silent();
  });
  it('with an offer', async () => {
    await speaking();
    await act(async () => { useDriverRideStore.setState({ incomingRequests: [{ id: 'r-1' }] as never }); });
    silent();
    expect(queryAllButtons(tr('assistant.voice_play', { name: 'Pancho' }))).toEqual([]);
  });
});

describe('the mouth', () => {
  // As the app starts. Until it knows the phone, nothing moves: that is how every test above runs.
  afterEach(resetMotionForTests);
  const mouths = () => [1, 2, 3].map((n) => [...document.querySelectorAll<HTMLElement>('div')].find((el) => el.style.backgroundImage.includes(`yani-boca${n}.webp`))!.parentElement!.style.opacity);
  it('is the one of the sound', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
    await act(async () => { startMotion(); });
    let mouth: -1 | 0 | 1 | 2 = 1;
    const Stage = () => <CharacterStage character="yani" mode="talk" height={300} label="Yani" voice={{ text: 'Oye', mouth: () => mouth }} />;
    await renderScreen(Stage);
    // It gets there and stays there: a mouth that moves by itself also passes by each one.
    const holds = async (now: string[]) => {
      await waitFor(() => expect(mouths()).toEqual(now));
      for (let n = 0; n < 10; n++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
        expect(mouths()).toEqual(now);
      }
    };
    await holds(['0', '1', '0']);
    mouth = -1;
    await holds(['0', '0', '0']);
    mouth = 2;
    await holds(['0', '0', '1']);
  });
  it('is not covered by the words on a short phone: the character stands a little higher', async () => {
    const size = vi.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 1 });
    const drawn = async (height: number, heard: boolean) => {
      const screen = await renderScreen(() => <CharacterStage character="pancho" mode="talk" height={height} label="Pancho" voice={heard ? { text: 'Oye', mouth: () => 1 } : undefined} />);
      const { top, width } = byId('assistant-pose-talk')!.style;
      await screen.unmount();
      const [, mouth, , lips] = LOOKS.pancho.mouth;
      return { top: parseFloat(top), mouthEnds: parseFloat(top) + ((mouth + lips) * parseFloat(width)) / BODY_RATIO };
    };
    // The words take the last 76 points.
    expect(await drawn(318, true)).toEqual(await drawn(318, false));
    const quiet = await drawn(300, false);
    const heard = await drawn(300, true);
    expect(quiet.mouthEnds).toBeGreaterThan(300 - 76);
    expect(heard.mouthEnds).toBeCloseTo(300 - 76);
    // With big letters there is hardly any picture: the head stays in it.
    expect((await drawn(190, false)).top - (await drawn(190, true)).top).toBe(16);
    size.mockRestore();
  });
  it('does not move for who asked for less movement, and the words are there', async () => {
    await renderScreen(() => <CharacterStage character="yani" mode="talk" height={300} label="Yani" voice={{ text: 'Oye', mouth: () => 1 }} />);
    expect(byId('assistant-voice-text')!.textContent).toBe('Oye');
    expect(document.body.innerHTML).not.toContain('yani-boca');
  });
});
