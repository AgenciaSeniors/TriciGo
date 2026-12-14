// The driver's unread count, as the screen tests fake it.
import type { FakeRequest } from '@tricigo/screen-test/fakeSupabase';

/**
 * A request for the unread total: the HEAD of getUnreadCount, or the GET of getUnreadSnapshot,
 * which brings the total and the ids of the newest unread notifications.
 */
export function isUnreadCount(req: Pick<FakeRequest, 'method' | 'path'>): boolean {
  if (req.method === 'HEAD') return true;
  if (req.method !== 'GET') return false;
  const query = new URL(req.path, 'https://screen.test').searchParams;
  return query.get('select') === 'id' && query.get('read') === 'eq.false';
}

/** The server's answer: the total, and the ids of the newest unread notifications. */
export function unreadCountResponse(count: number, ids: string[] = []): Response {
  return new Response(JSON.stringify(ids.map((id) => ({ id }))), {
    headers: {
      'content-type': 'application/json',
      'content-range': `${ids.length ? `0-${ids.length - 1}` : '*'}/${count}`,
    },
  });
}
