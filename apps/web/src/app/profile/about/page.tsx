'use client';

import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n/web';
import { SupportMailRow } from '@/components/SupportContact';
import { AccountPage } from '@/components/ui/AccountPage';
import { Card, Group, List, Row } from '@/components/ui/Group';
import { Wordmark } from '@/components/ui/Wordmark';
import styles from '@/components/ui/ui.module.css';

/** Who runs TriciGo, its documents and how to write to it. */
export default function AboutPage() {
  const { t } = useTranslation('web');
  return (
    <AccountPage title={t('profile.menu_about')}>
      <section className={styles.stack}>
        <Card padded>
          <Image src="/images/blog/bienvenidos-tricigo-cuba.webp" alt={t('home.demo_team')} width={1280} height={640} unoptimized style={{ width: '100%', height: 'auto', borderRadius: '1rem', marginBottom: '1rem' }} />
          <Wordmark />
          <p className={styles.prose}>{t('profile.about_description')}</p>
        </Card>
        <List>
          <Row icon="shield" title={t('profile.about_privacy')} href="/privacy" />
          <Row icon="document" title={t('profile.about_terms')} href="/terms" />
          <Row icon="chat" title={t('profile.menu_blog')} href="/blog" />
        </List>
      </section>
      <Group
        title={t('profile.about_contact')}
        note={
          <p>
            {t('profile.about_operator')}
            <br />
            CUI 54552055 &middot; Nr. Reg. Com. J2026027319006
            <br />
            Str. Lungă nr. 149, Ap. P3, Brașov, {t('profile.about_country')}
          </p>
        }
      >
        <List>
          <SupportMailRow />
          <Row icon="info" title={t('support.contact_page_link')} href="/contact" />
        </List>
      </Group>
    </AccountPage>
  );
}
