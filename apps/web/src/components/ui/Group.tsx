import { useId, type ReactNode } from 'react';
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

/** Rows in one card, announced as a list: Safari forgets a list without bullets, hence the role. */
export function List({ children }: { children: ReactNode }) {
  return <ul role="list" className={`${styles.card} ${styles.list}`}>{children}</ul>;
}

interface RowProps {
  title: ReactNode;
  detail?: ReactNode;
  icon?: IconName;
  /** A page of the site, or an address outside it (https:, mailto:, tel:). */
  href?: string;
  /** Opens another tab. Only for an address outside the site. */
  newTab?: boolean;
}

/** One row of a List. The whole row is the link, at least 56px tall. */
export function Row({ title, detail, icon, href, newTab }: RowProps) {
  const body = (
    <>
      {icon && <span className={styles.rowIcon}><Icon name={icon} /></span>}
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>{title}</span>
        {detail && <span className={styles.rowDetail}>{detail}</span>}
      </span>
    </>
  );
  if (!href) {
    return <li className={styles.item}><div className={styles.row}>{body}</div></li>;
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
