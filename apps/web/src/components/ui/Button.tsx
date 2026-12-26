import type { ButtonHTMLAttributes, CSSProperties, ReactNode, Ref } from 'react';
import Link from 'next/link';
import { Icon, type IconName } from './Icon';
import styles from './ui.module.css';

/** primary: the one thing to do on the page. secondary: everything else. danger: ends or removes something. */
export type ButtonLook = 'primary' | 'secondary' | 'danger';

interface Look {
  look?: ButtonLook;
  small?: boolean;
  /** The width of its container. */
  wide?: boolean;
}

function classes({ look = 'secondary', small, wide }: Look): string {
  return [styles.button, styles[look], small && styles.small, wide && styles.wide].filter(Boolean).join(' ');
}

// At 200% text size two fixed gutters can split a single word of the label.
const fit = (small?: boolean): CSSProperties => ({
  maxWidth: '100%',
  paddingInline: small ? 'min(4vw, 14px)' : 'min(6vw, var(--space-lg))',
});

type ButtonProps = Look & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> & {
  /** Its action is on its way: the button keeps its text and takes no second press. */
  busy?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * The button of the account pages: 48px tall, 44px when small. A busy button
 * stays enabled for the browser, so it keeps the focus, and ignores a press.
 */
export function Button({ look, small, wide, busy, onClick, type = 'button', children, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={classes({ look, small, wide })}
      style={fit(small)}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={busy ? (event) => event.preventDefault() : onClick}
    >
      {children}
    </button>
  );
}

/** A button that is only a drawing. `label` says what it does and to what. */
export function IconButton({ icon, label, busy, onClick }: { icon: IconName; label: string; busy?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={styles.iconButton}
      aria-label={label}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={() => { if (!busy) onClick(); }}
    >
      <Icon name={icon} />
    </button>
  );
}

/**
 * A link that looks like a button: it goes somewhere. An anchor of the page
 * stays a plain link, so the keyboard goes on from where the page scrolled to.
 */
export function ButtonLink({ href, look, small, wide, newTab, children }: Look & {
  href: string;
  /** Opens another tab. Only for an address outside the site. */
  newTab?: boolean;
  children: ReactNode;
}) {
  const props = { href, className: classes({ look, small, wide }), style: fit(small) };
  return href.startsWith('/')
    ? <Link {...props}>{children}</Link>
    : <a {...props} {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;
}
