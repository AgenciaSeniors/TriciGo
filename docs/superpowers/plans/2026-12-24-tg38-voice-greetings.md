# Spoken greetings of La Piquera: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** the character that a driver chooses says a greeting, with the mouth following the sound.

**Architecture:** the recordings and their mouths are data (`voices.ts`); one hook owns the player and says what the mouth does now
(`useVoice.ts`); the stage draws it and the screen decides when it sounds.

**Tech Stack:** Expo SDK 55, expo-audio 55.0.15, vitest with `@tricigo/screen-test`.

**Spec:** `docs/superpowers/specs/2026-12-24-tg38-voice-greetings-design.md`

## Global constraints

- Texts of the app in es, en and pt. What the recording says is Spanish in every language and only shows in Spanish.
- expo-audio throws on an iPhone with `playsInSilentMode: false` and `duckOthers` together. Android: `duckOthers`; iPhone: `mixWithOthers`.
- One player for each time it is said, removed when it ends: a player that stays would go on by itself after a call.
- Nothing about the voice may stop the assistant: without sound, everything else is as today.

## Review focus

1. A call or another app takes the sound: it ends there and does not come back when the call ends.
2. The driver goes to another screen, or puts the app away, in the middle of it: silence.
3. The recording does not load or never starts: no text left on the picture, no mouth moving.
4. Two taps on the button, or choosing another one quickly: one voice at a time.
5. An offer arrives while the character talks: silence at once.

### Task 1: the recordings and the mouth

**Files:** create `apps/driver/assets/assistant/voces/{pancho,yani,rafa,mariela}.mp3`, `apps/driver/src/components/assistant/voices.ts`; test
`apps/driver/src/components/assistant/__tests__/voices.test.ts`.

**Produces:** `VOICES: Record<AssistantCharacter, { source: AudioSource; words: [string, string]; second: number; mouths: string }>`;
`MOUTH_FPS = 40`; `VOICE_TICK_MS = 80`; `type Mouth = -1 | 0 | 1 | 2` (closed, half, open, round);
`mouthAt(mouths: string, seconds: number): Mouth`: over the pictures of one tick, lips together win; if not, the mean.

- [x] Tests: the four letters pairs to the four mouths; one `ZZ` in the tick closes it; before the start, after the end and with a broken
  text it is closed; each recording lasts what its mouths say (bytes of the MP3 at 40 kbps against pairs / 40, 0.2 s); in each greeting the
  four mouths appear.
- [x] Red, `voices.ts`, green, commit.

### Task 2: one voice at a time

**Files:** create `apps/driver/src/components/assistant/useVoice.ts`, `packages/screen-test/src/stubs/expo-audio.ts` (in `NATIVE_STUBS`, reset between
tests); test `apps/driver/src/components/assistant/__tests__/useVoice.test.tsx`.

**Produces:** `useVoice(): { speaking: string | null; mouth: () => Mouth; say(character): void; stop(): void }`. `speaking` is the part that is
being said, from the moment there is sound until it ends.

- [x] Tests: it sounds, the mouth follows the time of the player between two of its messages, and it ends; `say` again stops the first; `stop`,
  leaving the screen and the app going away remove the player; a pause that nobody asked for ends it; no sound in 4 s ends it; a player
  that throws leaves everything as it was; the mode of each phone.
- [x] Red, `useVoice.ts`, green, commit.

### Task 3: on the screen

**Files:** modify `CharacterStage.tsx` (`voice?: { mouth: () => Mouth; text: string }`), `AssistantScreen.tsx`, the three `driver.json`
(`assistant.voice_play` "Escuchar a {{name}}", `assistant.voice_stop` "Parar la voz"); tests in `assistant.screen.test.tsx`; the guide
`docs/help/conductor/*/asistente.*.md` and `guides.ts`.

- [x] Tests: choosing one says it once, with its text on the picture; opening again does not; the button says it and stops it; serious news,
  a screen reader, English and an offer: nothing by itself; a question, the keyboard and leaving stop it.
- [x] Red, the screen, green, commit.

### Task 4: look at it and close

- [x] A page with the four, the same `mouthAt` and the same pictures, to listen and look.
- [x] Types, texts, guides, the screens of the assistant and its entries. Local commit, nothing pushed.
