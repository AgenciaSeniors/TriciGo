// The card of the pages that a link of an e-mail opens (lib/signedEmailLink.ts).

import type { CSSProperties, ReactNode } from 'react';

export function EmailLinkCard({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  return (
    <main style={pageStyle}>
      <div className="card-base" style={cardStyle} aria-live="polite">
        <p style={eyebrowStyle}>{eyebrow}</p>
        {children}
      </div>
    </main>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h1 style={headingStyle}>{children}</h1>;
}

export function Text({ children }: { children: ReactNode }) {
  return <p style={textStyle}>{children}</p>;
}

interface ButtonProps {
  /** What it says while it works. */
  busyLabel: string;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}

export function PrimaryButton({ busy, busyLabel, disabled, onClick, children }: ButtonProps) {
  return (
    <button type="button" className="btn-base btn-primary-solid" style={ctaStyle} disabled={disabled} onClick={onClick}>
      {busy ? busyLabel : children}
    </button>
  );
}

export function SecondaryButton({ busy, busyLabel, disabled, onClick, children }: ButtonProps) {
  return (
    <button
      type="button"
      className="btn-base btn-secondary-outline"
      style={ctaStyle}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? busyLabel : children}
    </button>
  );
}

const BADGE_TONES: Record<'brand' | 'success' | 'warning', CSSProperties> = {
  brand: { background: 'var(--primary-alpha-10)', color: 'var(--primary-text)' },
  success: { background: 'rgba(34, 197, 94, 0.12)', color: 'var(--success)' },
  warning: { background: 'var(--warning-bg)', color: 'var(--warning-text)' },
};

export function Badge({ tone, children }: { tone: keyof typeof BADGE_TONES; children: ReactNode }) {
  return <div style={{ ...badgeStyle, ...BADGE_TONES[tone] }}>{children}</div>;
}

export function MailIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

// The card starts near the top: these pages open from an e-mail, often on a first visit, and the cookie
// notice covers the lower part of a phone. Its button has to stay above it.
const pageStyle: CSSProperties = {
  minHeight: '70vh',
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  padding: 'var(--space-md) var(--space-md) var(--space-2xl)',
  background: 'var(--bg-page)',
};

const cardStyle: CSSProperties = {
  width: '100%',
  maxWidth: 440,
  padding: 'var(--space-xl) var(--space-lg)',
  borderRadius: 'var(--radius-xl)',
  boxShadow: 'var(--shadow-card)',
  textAlign: 'center',
};

const eyebrowStyle: CSSProperties = {
  margin: '0 0 var(--space-lg)',
  fontSize: 'var(--text-xs)',
  fontWeight: 600,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: 'var(--text-tertiary)',
};

const badgeStyle: CSSProperties = {
  width: 56,
  height: 56,
  margin: '0 auto var(--space-md)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 'var(--radius-full)',
};

const headingStyle: CSSProperties = {
  margin: '0 0 var(--space-sm)',
  fontSize: 'var(--text-2xl)',
  fontWeight: 700,
  lineHeight: 1.25,
  color: 'var(--text-primary)',
};

const textStyle: CSSProperties = {
  margin: 0,
  fontSize: 'var(--text-md)',
  lineHeight: 1.6,
  color: 'var(--text-secondary)',
};

const ctaStyle: CSSProperties = {
  display: 'flex',
  width: '100%',
  marginTop: 'var(--space-lg)',
  padding: 'var(--space-md) var(--space-lg)',
  borderRadius: 'var(--radius-lg)',
  fontSize: 'var(--text-lg)',
};

export const linkStyle: CSSProperties = {
  color: 'var(--primary-text)',
  fontWeight: 600,
};
