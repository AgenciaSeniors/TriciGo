// The driver's unread count, as the screen tests fake it.
import type { FakeRequest } from '@tricigo/screen-test/fakeSupabase';

/**
 * A request for the unread total: the HEAD of getUnreadCount, or the GET of getDriverUnreadSnapshot,
 * which brings the total and the ids of the newest unread notifications.
 */
export function isUnreadCount(req: Pick<FakeRequest, 'method' | 'path'>): boolean {
  if (req.method === 'HEAD') return true;
  if (req.method !== 'GET') return false;
  const query = new URL(req.path, 'https://screen.test').searchParams;
  return query.get('select') === 'id,created_at' && query.get('read') === 'eq.false';
}

/** `created_at` of the newest sampled notification; each next one is a minute older. */
const SAMPLE_NEWEST_AT = Date.parse('2026-12-13T12:00:00.000Z');

/** The `created_at` the answer gives the id at this place of the sample (0 is the newest). */
export function sampledAt(index: number): string {
  return new Date(SAMPLE_NEWEST_AT - index * 60_000).toISOString();
}

/** The server's answer: the total, and the ids of the newest unread notifications. */
export function unreadCountResponse(count: number, ids: string[] = [], newestIndex = 0): Response {
  const rows = ids.map((id, index) => ({ id, created_at: sampledAt(newestIndex + index) }));
  return new Response(JSON.stringify(rows), {
    headers: {
      'content-type': 'application/json',
      'content-range': `${ids.length ? `0-${ids.length - 1}` : '*'}/${count}`,
    },
  });
}
