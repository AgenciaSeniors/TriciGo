// The notices of TriciGo in this browser (TG-18). It shows what supabase/functions/_shared/web-push.ts
// sends and opens its page, and nothing else: it keeps no copy of the site and has no fetch handler, so
// no request of the site goes through here. Registered by src/lib/webPush.ts when somebody turns the
// notices on, never before. Plain JavaScript: this file is served as it is.

const INBOX = '/notifications';

/**
 * A page of this site, whatever the notice says. The same rule as safeInternalPath
 * (packages/utils/src/htmlSafety.ts), which src/__tests__/pushWorker.test.ts compares with this one.
 */
function internalPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return INBOX;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return INBOX;
  try {
    const url = new URL(raw, self.location.origin);
    const path = url.pathname + url.search + url.hash;
    return url.origin === self.location.origin && !path.startsWith('//') ? path : INBOX;
  } catch {
    return INBOX;
  }
}

// A new version works at once: there is no page that depends on the old one.
self.addEventListener('install', () => { self.skipWaiting(); });

/** How long the server has to answer. A browser takes the permission away from a site that shows nothing. */
const ASK_MS = 6000;

/** Nothing of anybody: for a notice that cannot be confirmed. The inbox asks who is signed in. */
const UNCONFIRMED = { title: 'TriciGo', body: 'Abre TriciGo para ver tus avisos.', path: INBOX };

/**
 * Whether the sign-in that this notice was sent to still gets them. A push service can hand over a notice
 * minutes after somebody signed out on another device, with no page open here to give up the address.
 */
async function askServer(id) {
  // The address of the server and its public key, as src/lib/webPush.ts registers this file.
  const server = new URL(self.location.href).searchParams;
  const answer = await fetch(new URL('/rest/v1/rpc/is_web_push_current', server.get('api')).href, {
    method: 'POST',
    headers: { apikey: server.get('key'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_id: id }),
  });
  return answer.ok && (await answer.json()) === true;
}

/** Anything but a yes in time is a no. */
function isCurrent(id) {
  const late = new Promise((resolve) => { setTimeout(() => resolve(false), ASK_MS); });
  return Promise.race([askServer(id).catch(() => false), late]);
}

async function show(data) {
  let notice = null;
  try { notice = data && data.json(); } catch { /* Not one of ours. */ }
  const { title, body, path } = notice && notice.title && await isCurrent(notice.id) ? notice : UNCONFIRMED;
  await self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    // The same notice twice takes the place of the first one.
    tag: [title, body, path].join('\n'),
    data: { path: internalPath(path) },
  });
}

self.addEventListener('push', (event) => { event.waitUntil(show(event.data)); });

async function open(path) {
  const url = new URL(path, self.location.origin).href;
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Never takes a tab to another page: what the person was doing there would be lost.
  const there = tabs.find((tab) => tab.url === url);
  return there ? there.focus() : self.clients.openWindow(url);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(internalPath(event.notification.data && event.notification.data.path)));
});
