'use client';

import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { getSupabaseClient } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { AccountPage } from '@/components/ui/AccountPage';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonPage } from '@/components/WebSkeleton';
import { redirectToLogin } from '@/lib/loginReturn';

/**
 * Pages of /profile that show nothing of the account. They open at once, also
 * without a session or a connection: whoever needs help may have neither.
 */
const OPEN_PAGES = ['/profile/help', '/profile/about'];

/** The guard of every page under /profile (BUG-015, TG-17). */
export default function ProfileGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return OPEN_PAGES.includes(pathname) ? <>{children}</> : <SignedIn>{children}</SignedIn>;
}

/**
 * auth-js keeps trying to renew an expired session for up to a minute before it
 * answers. After this long the page says that it could not open the account,
 * and it still opens by itself when an answer arrives.
 */
export const SESSION_PATIENCE_MS = 12_000;
/** Without a connection there is no answer to wait for. A session that is still valid is read at once. */
const OFFLINE_PATIENCE_MS = 1_000;

type Session =
  | { state: 'in'; userId: string }
  | { state: 'checking' | 'out' | 'unreachable' };

async function readSession(): Promise<Session> {
  try {
    const { data: { session }, error } = await getSupabaseClient().auth.getSession();
    if (session?.user) return { state: 'in', userId: session.user.id };
    // An expired session that could not be renewed for lack of a connection is
    // still a session: the login could not open it either.
    return { state: error?.name === 'AuthRetryableFetchError' ? 'unreachable' : 'out' };
  } catch {
    return { state: 'unreachable' };
  }
}

/**
 * Draws the page only for a signed-in account, and draws it anew when the
 * account changes in this tab or in another one: nothing of the previous
 * account stays on the screen.
 */
function SignedIn({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { t } = useTranslation('web');
  const [session, setSession] = useState<Session>({ state: 'checking' });
  const [retrying, setRetrying] = useState(false);
  const latest = useRef(0);

  const check = useCallback(async () => {
    const read = ++latest.current;
    setRetrying(true);
    const patience = setTimeout(() => {
      if (read !== latest.current) return;
      setSession((now) => (now.state === 'checking' ? { state: 'unreachable' } : now));
    }, navigator.onLine ? SESSION_PATIENCE_MS : OFFLINE_PATIENCE_MS);
    const next = await readSession();
    clearTimeout(patience);
    // A sign-in or a sign-out that happened meanwhile is newer than this read.
    if (read !== latest.current) return;
    setRetrying(false);
    setSession(next);
  }, []);

  useEffect(() => {
    void check();
    const { data } = getSupabaseClient().auth.onAuthStateChange((event, current) => {
      const userId = current?.user?.id;
      // The first event has no session both when there is none and when it could
      // not be renewed. check() tells the two apart.
      if (!userId && event !== 'SIGNED_OUT') return;
      latest.current++;
      setRetrying(false);
      setSession((now) => {
        if (!userId) return { state: 'out' };
        return now.state === 'in' && now.userId === userId ? now : { state: 'in', userId };
      });
    });
    return () => {
      latest.current++;
      data.subscription.unsubscribe();
    };
  }, [check]);

  useEffect(() => {
    if (session.state === 'out') redirectToLogin(router);
    if (session.state !== 'unreachable') return;
    window.addEventListener('online', check);
    return () => window.removeEventListener('online', check);
  }, [session.state, router, check]);

  if (session.state === 'in') return <Fragment key={session.userId}>{children}</Fragment>;
  if (session.state === 'unreachable') {
    return (
      <AccountPage title={t('nav.profile')} back={null}>
        <WebErrorState
          title={t('profile.unreachable_title')}
          description={t('profile.unreachable_desc')}
          onRetry={check}
          retrying={retrying}
        />
      </AccountPage>
    );
  }
  return <WebSkeletonPage />;
}
