'use client';

import { Fragment, useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { AccountPage } from '@/components/ui/AccountPage';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonPage } from '@/components/WebSkeleton';
import { redirectToLogin } from '@/lib/loginReturn';
import { useSession } from '@/lib/useSession';

/**
 * Draws the page only for a signed-in account, and draws it anew when the
 * account changes in this tab or in another one: nothing of the previous
 * account stays on the screen.
 */
export function SignedIn({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { t } = useTranslation('web');
  const { session, retry, retrying } = useSession();

  useEffect(() => { if (session.state === 'out') redirectToLogin(router); }, [session.state, router]);

  if (session.state === 'in') return <Fragment key={session.userId}>{children}</Fragment>;
  if (session.state === 'unreachable') {
    return (
      <AccountPage title={t('nav.profile')} back={null}>
        <WebErrorState
          title={t('profile.unreachable_title')}
          description={t('profile.unreachable_desc')}
          onRetry={retry}
          retrying={retrying}
        />
      </AccountPage>
    );
  }
  return <WebSkeletonPage />;
}
