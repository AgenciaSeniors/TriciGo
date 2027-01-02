/**
 * Where a promotion or an announcement stands in its own dates. The apps show it only while it is
 * 'open', so a push to everyone about one that has not started leads to nothing (TG-140).
 */
export function contentWindow(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
  now: Date = new Date(),
): 'upcoming' | 'open' | 'ended' {
  if (endsAt && new Date(endsAt) <= now) return 'ended';
  if (startsAt && new Date(startsAt) > now) return 'upcoming';
  return 'open';
}
