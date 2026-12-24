import { newUuid } from '@/lib/device';

/** Whoever sends the same words again within this time is trying again, not writing another message. */
const KEPT_MS = 10 * 60 * 1000;
const kept = new Map<string, { id: string; at: number }>();

/**
 * The id a message goes with. When the answer to one is lost nobody knows whether it arrived, and the
 * driver can leave the card and open another one with the same words: with the same id the server
 * does not write it twice. `parts` is all that makes it a different message: who, what and about what.
 */
export function messageId(parts: ReadonlyArray<string | null>, now: number = Date.now()): string {
  for (const [key, { at }] of kept) if (Math.abs(now - at) >= KEPT_MS) kept.delete(key);
  const key = JSON.stringify(parts);
  const known = kept.get(key);
  if (known) return known.id;
  const id = newUuid();
  kept.set(key, { id, at: now });
  return id;
}
