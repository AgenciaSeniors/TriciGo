import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './ui.module.css';

/**
 * The same inside a page that shows other things too: a card with one line and
 * what to do. `error` is read out loud when it appears.
 */
export function CardMessage({ tone = 'empty', children, action }: {
  tone?: 'empty' | 'error';
  children: ReactNode;
  /** One button. */
  action?: ReactNode;
}) {
  return (
    <div className={`${styles.card} ${styles.padded} ${styles.message}`} {...(tone === 'error' ? { role: 'alert' } : {})}>
      <p className={styles.messageText}>
        {tone === 'error' && <Icon name="warning" className={styles.messageIcon} />}
        <span>{children}</span>
      </p>
      {action}
    </div>
  );
}

/**
 * What a list shows when it has nothing to list: the ring and the texts of the
 * app's empty and error states. WebEmptyState and WebErrorState are its two
 * uses. The red of `error` never stands alone: the title says what happened.
 */
export function StateMessage({ icon, tone = 'empty', title, description, children }: {
  icon: IconName;
  tone?: 'empty' | 'error';
  title: string;
  description?: ReactNode;
  /** What to do next: one button. */
  children?: ReactNode;
}) {
  return (
    <div
      className={styles.state}
      // The gutters shrink with the screen and a long word can break, so enlarged text stays inside.
      style={{ padding: '3rem min(3vw, 1rem)', overflowWrap: 'anywhere' }}
      {...(tone === 'error' ? { role: 'alert' } : {})}
    >
      <span aria-hidden="true" className={tone === 'error' ? `${styles.stateIcon} ${styles.stateIconError}` : styles.stateIcon}>
        <Icon name={icon} size={30} />
      </span>
      <h2 className={styles.stateTitle} style={{ fontSize: 'clamp(1rem, 10vw, var(--text-xl))' }}>{title}</h2>
      {description && <p className={styles.stateText}>{description}</p>}
      {children && <div className={styles.stateAction}>{children}</div>}
    </div>
  );
}
