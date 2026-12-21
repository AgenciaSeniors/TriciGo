'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/Card';
import { LoadingScreen } from '@/components/ui/LoadingScreen';
import { PageHeader } from '@/components/ui/PageHeader';
import styles from '@/components/ui/info.module.css';
import { Wordmark } from '@/components/ui/Wordmark';
import { getSupabaseClient } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { redirectToLogin } from '@/lib/loginReturn';

export default function AboutPage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setAuthLoading(false);
    });
  }, []);

  if (authLoading) return <LoadingScreen message={t('profile.loading')} />;

  if (!userId) {
    redirectToLogin(router);
    return null;
  }

  const linkItems = [
    { label: t('profile.about_privacy'), href: '/privacy' },
    { label: t('profile.about_terms'), href: '/terms' },
    { label: t('profile.menu_blog'), href: '/blog' },
  ];

  return (
    <main className={styles.page}>
      <div className={styles.content}>
        <PageHeader
          backHref="/profile"
          backLabel={t('back', { ns: 'common' })}
          title={t('profile.menu_about')}
        />
        <Card>
          <div className={styles.intro}>
            <h2><Wordmark /></h2>
            <p>{t('profile.about_description')}</p>
          </div>
        </Card>
        <Card flush>
          {linkItems.map((item) => (
            <Link key={item.href} href={item.href} className={styles.row}>
              <span>{item.label}</span>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </Link>
          ))}
        </Card>
        <Card>
          <h2>{t('profile.about_contact')}</h2>
          <a href="mailto:soporte@tricigo.com" className={styles.mail}>
            soporte@<wbr />tricigo.com
          </a>
          <p className={styles.details}>
            {t('profile.about_operator')}
            <br />
            CUI 54552055 &middot; Nr. Reg. Com. J2026027319006
            <br />
            Str. Lungă nr. 149, Ap. P3, Brașov, {t('profile.about_country')}
          </p>
        </Card>
      </div>
    </main>
  );
}
