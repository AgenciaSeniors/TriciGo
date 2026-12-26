import { useId, type ReactNode, type Ref } from 'react';
import Link from 'next/link';
import { Icon, type IconName } from './Icon';
import styles from './ui.module.css';

/** A titled part of an account page: its title is an h2, and what follows belongs to it. */
export function Group({ title, action, note, id, children }: {
  title: string;
  /** A small button beside the title. */
  action?: ReactNode;
  /** Under the content: one line, or the button that closes the group. */
  note?: ReactNode;
  /** The anchor of the group. */
  id?: string;
  children: ReactNode;
}) {
  const own = useId();
  const titleId = `${id ?? own}-title`;
  return (
    <section id={id} className={styles.group} aria-labelledby={titleId}>
      <div className={styles.groupHead}>
        <h2 id={titleId} className={styles.groupTitle}>{title}</h2>
        {action}
      </div>
      {children}
      {note && <div className={styles.groupNote}>{note}</div>}
    </section>
  );
}

/** A surface with the site's edge. `padded` when its content brings no padding of its own. */
export function Card({ padded, children }: { padded?: boolean; children: ReactNode }) {
  return <div className={padded ? `${styles.card} ${styles.padded}` : styles.card}>{children}</div>;
}

/** The cards of what a service offers, side by side and all of one height when they fit. */
export function FeatureGrid({ children }: { children: ReactNode }) {
  return <div className={styles.features}>{children}</div>;
}

/** One thing a service offers: an icon, its name and one sentence, in a card of its own. */
export function Feature({ icon, title, description }: { icon: IconName; title: string; description: string }) {
  return (
    <div className={`${styles.card} ${styles.padded}`}>
      <span className={styles.rowIcon}><Icon name={icon} /></span>
      <h3 className={styles.featureTitle}>{title}</h3>
      <p className={styles.featureText}>{description}</p>
    </div>
  );
}

/**
 * Rows in one card, announced as a list: Safari forgets a list without bullets,
 * hence the role. `label` names a list that is about one person or thing.
 */
export function List({ label, children }: { label?: string; children: ReactNode }) {
  return <ul role="list" aria-label={label} className={`${styles.card} ${styles.list}`}>{children}</ul>;
}

/** What to do, in order. */
export function Steps({ children }: { children: readonly string[] }) {
  return (
    <ol role="list" className={`${styles.card} ${styles.list}`}>
      {children.map((step, i) => (
        <li key={step} className={styles.item}>
          <div className={styles.row}>
            <span aria-hidden="true" className={`${styles.rowIcon} ${styles.stepNumber}`}>{i + 1}</span>
            <span className={`${styles.rowText} ${styles.text}`}>{step}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Two or three figures side by side, each with what it counts. */
export function Figures({ children }: { children: readonly { label: string; value: string }[] }) {
  return (
    <dl className={`${styles.card} ${styles.figures}`}>
      {children.map(({ label, value }) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

interface RowProps {
  title: ReactNode;
  detail?: ReactNode;
  /** Its Badge, under the text: a long name and enlarged text leave no room beside it. */
  state?: ReactNode;
  icon?: IconName;
  /** The red of danger, for a call to an emergency service and nothing else. */
  danger?: boolean;
  /** How full a thin bar under the text is, from 0 to 1. The text already says it: a reader skips the bar. */
  meter?: number;
  /** A page of the site, or an address outside it (https:, mailto:, tel:). */
  href?: string;
  /** Opens another tab. Only for an address outside the site. */
  newTab?: boolean;
  /** A photo in the place of the icon. */
  photo?: string | null;
  /** Its button or its amount, at its end. Only for a row without `href`. */
  end?: ReactNode;
  /** The text is a button of its own, apart from what is in `end`. */
  onPress?: () => void;
  pressed?: boolean;
  /** To put the focus on the row when what had it left the page. Only for a row without `href`. */
  ref?: Ref<HTMLLIElement>;
}

/** One row of a List. The whole row is the link, at least 56px tall. */
export function Row({ title, detail, state, icon, danger, meter, href, newTab, photo, end, onPress, pressed, ref }: RowProps) {
  const body = (
    <>
      {photo
        ? <img src={photo} alt="" className={styles.rowPhoto} />
        : icon && <span className={danger ? `${styles.rowIcon} ${styles.dangerIcon}` : styles.rowIcon}><Icon name={icon} /></span>}
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{title}</span>
        {detail && <span className={styles.rowDetail}>{detail}</span>}
        {meter !== undefined && (
          <span aria-hidden="true" className={styles.meter}>
            <span style={{ width: `${Math.max(0, Math.min(1, meter)) * 100}%` }} />
          </span>
        )}
        {state && <span className={styles.rowState}>{state}</span>}
      </span>
    </>
  );
  if (!href) {
    return (
      <li ref={ref} tabIndex={ref ? -1 : undefined} className={styles.item}>
        <div className={end ? `${styles.row} ${styles.rowWrap}` : styles.row}>
          {onPress ? <button type="button" aria-pressed={pressed} className={styles.rowPress} onClick={onPress}>{body}</button> : body}
          {end}
        </div>
      </li>
    );
  }
  const inSite = href.startsWith('/');
  const className = `${styles.row} ${styles.action}`;
  return (
    <li className={styles.item}>
      {inSite ? (
        <Link href={href} className={className}>
          {body}
          <Icon name="chevronRight" size={18} className={styles.rowEnd} />
        </Link>
      ) : (
        <a href={href} className={className} {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
          {body}
          <Icon name="external" size={18} className={styles.rowEnd} />
        </a>
      )}
    </li>
  );
}
