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
  // eslint-disable-next-line no-control-regex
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

self.addEventListener('push', (event) => {
  let notice = null;
  try { notice = event.data && event.data.json(); } catch { /* A browser takes the permission away from a site that shows nothing. */ }
  const title = (notice && notice.title) || 'TriciGo';
  const body = (notice && notice.body) || '';
  const path = internalPath(notice && notice.path);
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    // The same notice twice takes the place of the first one.
    tag: [title, body, path].join('\n'),
    data: { path },
  }));
});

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
