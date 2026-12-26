import type { ReactNode } from 'react';
import styles from './ui.module.css';

/** The state of something in one or two words. The words say it; the color only helps. */
export type BadgeTone = 'neutral' | 'orange' | 'green' | 'red' | 'amber';

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
}
