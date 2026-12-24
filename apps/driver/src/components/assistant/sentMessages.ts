import { serverNowMs } from '@tricigo/api';
import { newUuid } from '@/lib/device';

/** Whoever sends the same words again within this time is trying again, not writing another message. */
const SAME_MS = 10 * 60 * 1000;
/** Nobody writes the same words more times than these: after that, only trying again is lost. */
const MOST = 30;

/** From when on one with the same words is the same one. */
export const sameSince = (): number => serverNowMs() - SAME_MS;

/** 52 bits, in hexadecimal (cyrb53). */
function hash(text: string, seed: number): string {
  let a = 0xdeadbeef ^ seed;
  let b = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0').slice(-13);
}
/** The words say their own id: the same ones, the same id, and nothing to remember. */
function idOf(text: string, nth: number): string {
  const hex = [1, 2, 3].map((seed) => hash(`${nth} ${text}`, seed)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(12, 15)}-a${hex.slice(15, 18)}-${hex.slice(18, 30)}`;
}

/**
 * When the answer to one is lost nobody knows whether it arrived, and the driver can leave the card and
 * open another one with the same words, or close the app and open it again. The id comes from the words
 * (`parts` is all that makes it a different message: who, what, and about what), so the server is the
 * one that remembers: it does not write the same id twice, and gives the one that was there.
 */
export async function sendOnce<Row extends { created_at: string; repeated?: true }>(
  parts: ReadonlyArray<string | null>, since: number, write: (id: string) => Promise<Row>,
): Promise<Row> {
  const text = JSON.stringify(parts);
  for (let nth = 0; nth < MOST; nth++) {
    const row = await write(idOf(text, nth));
    // One from another day with the same words is another message: this is the next one.
    if (!row.repeated || Date.parse(row.created_at) >= since) return row;
  }
  return write(newUuid());
}
