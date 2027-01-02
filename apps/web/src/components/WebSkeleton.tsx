'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { Icon } from './ui/Icon';
import styles from './ui/ui.module.css';

/** With a slow line the bones alone look stuck: after this long the text says it is still on its way. */
export const SLOW_LOADING_MS = 8000;

/** One bone: a gray bar in the place of a line of text or an icon. */
export function WebSkeleton({ width = '100%', height = '1rem', rounded = '0.5rem' }: {
  width?: string; height?: string; rounded?: string;
}) {
  return <div aria-hidden="true" className={styles.bone} style={{ width, height, borderRadius: rounded, maxWidth: '100%' }} />;
}

/** The one line of a waiting list that can be read and heard, also with motion disabled. */
function Waiting() {
  const { t } = useTranslation('common');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_LOADING_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className={styles.waiting}>
      <Icon name="clock" size={18} />
      <span>{slow ? t('loading_slow') : t('loading')}</span>
    </div>
  );
}

export function WebSkeletonCard({ status }: { status?: boolean }) {
  return (
    <div className={`${styles.card} ${styles.boneCard}`}>
      {status ? <Waiting /> : <WebSkeleton width="60%" />}
      <WebSkeleton width="90%" height="0.75rem" />
      <WebSkeleton width="40%" height="0.75rem" />
    </div>
  );
}

/** A list of cards on its way. */
export function WebSkeletonList({ count = 3 }: { count?: number }) {
  // One readable status for the whole list.
  return <>{Array.from({ length: count }, (_, i) => <WebSkeletonCard key={i} status={i === 0} />)}</>;
}

/** Rows of a List on their way: an icon and two lines each, in one card. */
export function WebSkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className={styles.card}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={styles.item}>
          <div className={styles.row}>
            <WebSkeleton width="36px" height="36px" rounded="11px" />
            <div className={styles.boneLines}>
              {i === 0 ? <Waiting /> : <WebSkeleton width={i % 2 ? '45%' : '60%'} height="0.875rem" />}
              <WebSkeleton width={i % 2 ? '70%' : '50%'} height="0.75rem" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The labels and fields of a form on their way. */
export function WebSkeletonFields({ count = 3 }: { count?: number }) {
  return (
    <div className={styles.fields}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={styles.boneLines}>
          <WebSkeleton width="40%" height="0.75rem" />
          <WebSkeleton height="48px" rounded="12px" />
        </div>
      ))}
    </div>
  );
}

/** A whole page of the account on its way, in the frame of AccountPage: nothing moves when it arrives. */
export function WebSkeletonPage() {
  return (
    <main className={styles.page}>
      <div aria-hidden="true" className={styles.bonePageHead}>
        <WebSkeleton width="72px" height="0.875rem" />
        <WebSkeleton width="55%" height="1.75rem" />
      </div>
      <WebSkeletonRows count={5} />
    </main>
  );
}
