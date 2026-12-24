'use client';

import type { ReactNode, Ref } from 'react';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { Icon } from './Icon';
import styles from './ui.module.css';

interface AccountPageProps {
  title: string;
  /** One line under the title: what the page is for. */
  lead?: ReactNode;
  /** Where the link above the title goes. The profile, unless the page says otherwise; null for none. */
  back?: { href: string; label: string } | null;
  /** The one thing to do from the title: add, create. */
  action?: ReactNode;
  /** Beside the title: the photo of the account. */
  media?: ReactNode;
  /** To put the focus on the title when what had it left the page. */
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/**
 * The frame of every page of the account, Help and Support (TG-17): the same
 * width, the way back, the title and the space around them. A page draws this
 * frame also while it waits, so nothing moves when its content arrives.
 */
export function AccountPage({ title, lead, back, action, media, titleRef, children }: AccountPageProps) {
  const { t } = useTranslation('web');
  const link = back === undefined ? { href: '/profile', label: t('nav.profile') } : back;
  return (
    <main className={styles.page}>
      {link && (
        <Link href={link.href} className={styles.back}>
          <Icon name="arrowLeft" size={18} />
          {link.label}
        </Link>
      )}
      <div className={styles.head}>
        {media}
        <div className={styles.headText}>
          <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className={styles.title}>{title}</h1>
          {lead && (typeof lead === 'string' ? <p className={styles.lead}>{lead}</p> : <div className={styles.lead}>{lead}</div>)}
        </div>
        {action}
      </div>
      {children}
    </main>
  );
}
