// Screen tests — stand-in for expo-audio: a player is only what it was told. Nothing sounds, and nothing
// says that it does, until a test sends what the phone would (audioPlayers()[n].tell({ playing: true… })).
// setup-native.ts forgets the players between tests.
import { vi } from 'vitest';

type Status = { playing: boolean; currentTime: number; didJustFinish: boolean; isBuffering: boolean; isLoaded: boolean };
type Listener = (status: Status) => void;

export class FakeAudioPlayer {
  play = vi.fn();
  pause = vi.fn();
  removed = false;
  private listeners = new Set<Listener>();
  constructor(readonly source: unknown, readonly options?: { updateInterval?: number }) {}
  remove = vi.fn(() => { this.removed = true; });
  release = vi.fn();
  addListener(_event: 'playbackStatusUpdate', listener: Listener) {
    this.listeners.add(listener);
    return { remove: () => { this.listeners.delete(listener); } };
  }
  /** What the phone says of this player. */
  tell(status: Partial<Status>) {
    for (const listener of [...this.listeners]) listener({ playing: false, currentTime: 0, didJustFinish: false, isBuffering: false, isLoaded: true, ...status });
  }
}

let players: FakeAudioPlayer[] = [];
/** The players that were made in this test, the first one first. */
export const audioPlayers = (): readonly FakeAudioPlayer[] => players;
export const resetAudioPlayers = () => { players = []; };

export const createAudioPlayer = vi.fn((source: unknown, options?: { updateInterval?: number }) => {
  const player = new FakeAudioPlayer(source, options);
  players.push(player);
  return player;
});
export const setAudioModeAsync = vi.fn(async (_mode: object) => {});
