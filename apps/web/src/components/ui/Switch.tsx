import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './ui.module.css';

/**
 * One switch of a List. The whole row is the control: its title is the name,
 * its detail is read after it. While its save is on the way it keeps the focus
 * and takes no second press.
 */
export function SwitchRow({ title, detail, icon, on, busy, onChange }: {
  title: string;
  detail?: ReactNode;
  icon?: IconName;
  on: boolean;
  busy?: boolean;
  onChange: (on: boolean) => void;
}) {
  const detailId = useId();
  return (
    <li className={styles.item}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        aria-describedby={detail ? detailId : undefined}
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        className={`${styles.row} ${styles.action}`}
        onClick={() => { if (!busy) onChange(!on); }}
      >
        {icon && <span className={styles.rowIcon}><Icon name={icon} /></span>}
        <span className={styles.rowText}>
          <span className={styles.rowTitle}>{title}</span>
          {detail && <span id={detailId} className={styles.rowDetail}>{detail}</span>}
        </span>
        <span aria-hidden="true" className={on ? `${styles.switch} ${styles.switchOn}` : styles.switch} />
      </button>
    </li>
  );
}
