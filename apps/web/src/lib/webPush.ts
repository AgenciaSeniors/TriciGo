'use client';

import { useEffect } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseClient, webLocks } from '@tricigo/api';

/**
 * The notices of TriciGo in this browser (TG-18): the ones the apps get, for somebody who uses the
 * site. send-push writes to the address this browser gives (00878), and public/push-sw.js shows it.
 *
 * They belong to one sign-in on one browser. The server forgets the address when that session ends; here
 * the browser gives it up too, as soon as another session, or none, is open (useWebPushOwner), so nobody
 * gets the notices of who was here before and everybody turns on their own.
 */
export type WebPushState =
  /** The server cannot send them (yet): the site says nothing of them. */
  | 'unavailable'
  /** An iPhone or iPad gives them only to a site opened from the home screen. */
  | 'home_screen'
  | 'unsupported'
  /** The person, or their browser, said no to this site. Only the browser's own settings undo it. */
  | 'blocked'
  | 'off'
  | 'on';

export interface WebPush {
  state: WebPushState;
  /** The public key a subscription is made with. */
  serverKey: string;
}

/** The worker has no session and no configuration: it is told here which server to ask. Both are public. */
const WORKER = `/push-sw.js?${new URLSearchParams({
  api: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim(),
  key: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim(),
})}`;
/** The session this browser's address belongs to. */
const OWNER_KEY = 'tricigo_push_session';
const WORKER_TIMEOUT_MS = 20_000;

/** Every tab shares the address and its note: what one does with them ends before another starts. */
const oneTabAtATime = <T>(work: () => Promise<T>): Promise<T> => webLocks().run('tricigo-push', work);

function bytes(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

/** GoTrue's name for a sign-in, in the token. It stays when the token is renewed. */
function sessionId(session: Session | null): string | null {
  const claims = session?.access_token.split('.')[1];
  if (!claims) return null;
  try {
    return (JSON.parse(new TextDecoder().decode(bytes(claims))) as { session_id?: string }).session_id ?? null;
  } catch {
    return null;
  }
}

async function currentSessionId(): Promise<string | null> {
  const { data: { session }, error } = await getSupabaseClient().auth.getSession();
  if (error) throw error;
  return sessionId(session);
}

function readOwner(): string | null {
  try { return localStorage.getItem(OWNER_KEY); } catch { return null; }
}

async function call(fn: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await getSupabaseClient().rpc(fn, args);
  if (error) throw error;
  return data;
}

async function readServerKey(): Promise<string | null> {
  const { data, error } = await getSupabaseClient().functions.invoke('send-push', { method: 'GET' });
  if (!error) return (data as { vapid_public_key?: string | null } | null)?.vapid_public_key ?? null;
  // No answer at all is the connection: the page says so. Any other one is a server without notices.
  if (error.name === 'FunctionsFetchError') throw error;
  return null;
}

const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** An iPhone or iPad with the site in a tab. An iPad says it is a Mac. */
function isAppleTab(): boolean {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return apple && !window.matchMedia('(display-mode: standalone)').matches;
}

async function findSubscription(): Promise<{ registration?: ServiceWorkerRegistration; subscription: PushSubscription | null }> {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return { registration, subscription: (await registration?.pushManager.getSubscription()) ?? null };
}

/** One made with older keys of the project gets nothing any more. */
function isOf(subscription: PushSubscription, serverKey: string): boolean {
  const own = subscription.options.applicationServerKey;
  if (!own) return true;
  const now = bytes(serverKey);
  return new Uint8Array(own).every((byte, i) => byte === now[i]);
}

/** This browser gives up its address, and the notices of it that are still on the screen go. */
async function forget(): Promise<void> {
  const { registration, subscription } = await findSubscription();
  for (const shown of (await registration?.getNotifications()) ?? []) shown.close();
  await subscription?.unsubscribe();
  try { localStorage.removeItem(OWNER_KEY); } catch { /* It was not kept either. */ }
}

export async function readWebPush(): Promise<WebPush> {
  const serverKey = await readServerKey();
  if (!serverKey) return { state: 'unavailable', serverKey: '' };
  const is = (state: WebPushState): WebPush => ({ state, serverKey });
  if (!isSupported()) return is(isAppleTab() ? 'home_screen' : 'unsupported');
  if (Notification.permission === 'denied') return is('blocked');
  const { subscription } = await findSubscription();
  if (!subscription || Notification.permission !== 'granted' || !isOf(subscription, serverKey)) return is('off');
  if (readOwner() !== await currentSessionId()) return is('off');
  // The permission and the address say nothing of whether the server still has it.
  return is(await call('is_web_push_on', { p_endpoint: subscription.endpoint }) === true ? 'on' : 'off');
}

/** Only from a press of the person: it opens the question of the browser. 'dismissed': they closed it without an answer. */
export async function turnOnWebPush(serverKey: string): Promise<'on' | 'blocked' | 'dismissed'> {
  // The question goes first: after a wait, Safari and Firefox no longer count the press.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'dismissed';
  const owner = await currentSessionId();
  if (!owner) throw new Error('nobody is signed in');
  await oneTabAtATime(() => subscribe(serverKey, owner));
  return 'on';
}

async function subscribe(serverKey: string, owner: string): Promise<void> {
  await navigator.serviceWorker.register(WORKER, { scope: '/' });
  // It never says that the worker failed to start.
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('the worker did not start')), WORKER_TIMEOUT_MS); }),
  ]);
  try {
    // Always a new address: an old one can be of another person, or of older keys.
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    // Before anybody can write to it: without this note nobody would take it away at the end of the session.
    localStorage.setItem(OWNER_KEY, owner);
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(serverKey) });
    const { endpoint, keys } = subscription.toJSON();
    await call('register_web_push', { p_endpoint: endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth });
    // Another account signed in from another tab meanwhile: nobody asked for its notices.
    if (await currentSessionId() !== owner) throw new Error('the session changed');
  } catch (err) {
    await forget().catch(() => {});
    throw err;
  }
}

/** Off when either side let go: without the address the server has nowhere to write, and without the row it does not know it. */
export async function turnOffWebPush(): Promise<void> {
  let there: Promise<unknown> | undefined;
  const here = oneTabAtATime(async () => {
    const { subscription } = await findSubscription();
    if (subscription) {
      // Which one, and not the one of this session: this can arrive after another tab turned them on again.
      there = call('unregister_web_push', { p_endpoint: subscription.endpoint });
      // Looked at below: nobody waits for the server with the turn taken.
      there.catch(() => {});
    }
    await forget();
  });
  try {
    await here;
  } catch (err) {
    if (!there) throw err;
    await there.catch(() => { throw err; });
  }
}

/**
 * On every page: an address that is not of the session open now is given up. Signing out from the site
 * already took it from the server; this covers a session that ended any other way, and a server that did
 * not hear of it. Costs one read of localStorage to who never turned the notices on.
 */
export function useWebPushOwner(): void {
  useEffect(() => {
    const { auth } = getSupabaseClient();
    let alive = true;
    const check = (session: Session | null) => {
      const owner = readOwner();
      if (!alive || !owner || owner === sessionId(session) || !isSupported()) return;
      // Tried again on the next page when it fails: the note stays. Another tab may have changed it meanwhile.
      oneTabAtATime(async () => { if (readOwner() === owner) await forget(); }).catch(() => {});
    };
    void auth.getSession().then(({ data: { session }, error }) => {
      // A session that could not be renewed for lack of a connection is still one.
      if (!error) check(session);
    }, () => {});
    const { data } = auth.onAuthStateChange((event, session) => {
      if (session || event === 'SIGNED_OUT') check(session);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);
}
