import AsyncStorage from '@react-native-async-storage/async-storage';
import { newUuid } from '@/lib/device';

/** Whoever sends the same words again within this time is trying again, not writing another message. */
const KEPT_MS = 10 * 60 * 1000;
/** A phone that does not answer does not keep the driver waiting. */
const STORAGE_MS = 1500;
type Kept = Record<string, { id: string; at: number }>;
const kept = new Map<string, Kept>();

/** 53 bits of the message, and none of its words: what is written on the phone says nothing to whoever reads it. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const inTime = <T>(work: Promise<T>): Promise<T | null> =>
  Promise.race([work.catch(() => null), new Promise<null>((resolve) => { setTimeout(() => resolve(null), STORAGE_MS); })]);
const storageKey = (userId: string) => `@tricigo/assistant_sent:${userId}`;
async function stored(userId: string): Promise<Kept> {
  try {
    const value: unknown = JSON.parse((await inTime(AsyncStorage.getItem(storageKey(userId)))) ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Kept) : {};
  } catch {
    return {};
  }
}

let turn: Promise<unknown> = Promise.resolve();
/**
 * The id a message goes with. When the answer to one is lost nobody knows whether it arrived, and the
 * driver can leave the card and open another one with the same words, or close the app and open it
 * again: with the same id the server does not write it twice. So the id is written on the phone before
 * the message goes. `parts` is all that makes it a different message: what, and about what.
 */
export function messageId(userId: string, parts: ReadonlyArray<string | null>, now: number = Date.now()): Promise<string> {
  // One at a time: two that ask at once for the same words get the same id.
  const mine = turn.then(async () => {
    const known = { ...(await stored(userId)), ...kept.get(userId) };
    const live = Object.fromEntries(Object.entries(known).filter(([, one]) => Math.abs(now - one.at) < KEPT_MS));
    const key = fingerprint(JSON.stringify(parts));
    const { id } = (live[key] ??= { id: newUuid(), at: now });
    kept.set(userId, live);
    await inTime(AsyncStorage.setItem(storageKey(userId), JSON.stringify(live)));
    return id;
  });
  turn = mine.catch(() => {});
  return mine;
}
