'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabaseClient } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { redirectToLogin } from '@/lib/loginReturn';

/**
 * BUG-015 fix: auth guard for all profile/* pages (profile/layout.tsx).
 * Redirects unauthenticated users to /login.
 */
export default function ProfileGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { t } = useTranslation('common');
  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setIsAuthenticated(true);
      } else {
        redirectToLogin(router);
      }
      setAuthChecked(true);
    });
  }, [router]);

  if (!authChecked || !isAuthenticated) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg)',
      }}>
        <div style={{ textAlign: 'center', color: 'var(--text-tertiary, #999)' }}>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
            Trici<span style={{ color: 'var(--primary, #00C853)' }}>Go</span>
          </div>
          <p style={{ fontSize: '0.875rem' }}>{t('loading')}</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
