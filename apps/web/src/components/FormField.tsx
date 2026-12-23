'use client';

// The pieces of a web form that say what is missing (TG-135).
//
// - FormField: a label, the control, and the error right below it, tied to the
//   control with aria-describedby and aria-invalid. Before, the profile pages
//   said it in an alert() and the field showed nothing.
// - FieldError / FormMessage: an error under a field, or a message under a
//   whole form (a save that failed), read by screen readers when it appears.
// - FormButton: a button whose disabled state is still readable (the text
//   stays at 4.5:1 or more; opacity 0.6-0.7 left it at about 1.1:1, V08) and
//   that can say why it is disabled, below it.

import type { CSSProperties, ReactNode } from 'react';

export interface FieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

interface FormFieldProps {
  id: string;
  label: ReactNode;
  /** Shown below the field when present. */
  error?: string | null;
  /** A hint below the field, before any error. */
  hint?: ReactNode;
  children: (control: FieldControlProps) => ReactNode;
  style?: CSSProperties;
}

export const fieldErrorId = (id: string) => `${id}-error`;
export const fieldHintId = (id: string) => `${id}-hint`;

export const FIELD_LABEL_STYLE: CSSProperties = {
  display: 'block',
  fontSize: '0.85rem',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  marginBottom: '0.5rem',
};

export function FormField({ id, label, error, hint, children, style }: FormFieldProps) {
  const described = [hint ? fieldHintId(id) : null, error ? fieldErrorId(id) : null].filter(Boolean).join(' ');
  return (
    <div style={style}>
      <label htmlFor={id} style={FIELD_LABEL_STYLE}>{label}</label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(described ? { 'aria-describedby': described } : {}),
      })}
      {hint && (
        <p id={fieldHintId(id)} style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{hint}</p>
      )}
      {error && <FieldError id={fieldErrorId(id)}>{error}</FieldError>}
    </div>
  );
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    // The text keeps the page's text color (readable in both themes); the red
    // mark at its side says it is an error. var(--error) as text is 3.8:1 on white.
    <p id={id} role="alert" style={{ margin: '0.4rem 0 0', padding: '0.1rem 0 0.1rem 0.5rem', borderLeft: '3px solid var(--error)', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-primary)' }}>
      {children}
    </p>
  );
}

/** A message for the whole form: an error (role="alert") or a confirmation (role="status"). */
export function FormMessage({ tone, children, id }: { tone: 'error' | 'success'; children: ReactNode; id?: string }) {
  return (
    <p
      id={id}
      role={tone === 'error' ? 'alert' : 'status'}
      style={{
        margin: '0.75rem 0 0',
        padding: '0.65rem 0.85rem',
        borderRadius: '0.5rem',
        fontSize: '0.85rem',
        fontWeight: 600,
        border: '1px solid var(--border)',
        borderLeft: `4px solid ${tone === 'error' ? 'var(--error)' : 'var(--success)'}`,
        color: 'var(--text-primary)',
        background: 'var(--bg-card)',
      }}
    >
      {children}
    </p>
  );
}

/** The colors of a disabled button: readable, not faded (see disabledButtonContrast.test.ts). */
export const DISABLED_BUTTON_STYLE: CSSProperties = {
  background: 'var(--border)',
  color: 'var(--text-secondary)',
  border: '1px solid var(--border)',
  cursor: 'not-allowed',
  opacity: 1,
};

interface FormButtonProps {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  /** Why the button is disabled, shown below it. */
  missing?: string | null;
  /** Used to tie the "missing" text to the button. */
  id?: string;
  variant?: 'primary' | 'secondary';
  style?: CSSProperties;
  busy?: boolean;
}

export function FormButton({ children, onClick, type = 'button', disabled, missing, id, variant = 'primary', style, busy }: FormButtonProps) {
  const missingId = id && missing ? `${id}-missing` : undefined;
  const base: CSSProperties = {
    width: '100%',
    minHeight: 44,
    padding: '0.8rem 1rem',
    borderRadius: '0.75rem',
    fontSize: '0.95rem',
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: 'inherit',
  };
  const look: CSSProperties = disabled
    ? DISABLED_BUTTON_STYLE
    : variant === 'primary'
      ? { background: 'var(--primary)', color: 'var(--on-primary)', border: '1px solid var(--primary)' }
      : { background: 'transparent', color: 'var(--text-primary)', border: '1px solid var(--border)' };
  return (
    <div style={{ width: '100%' }}>
      <button
        id={id}
        type={type}
        onClick={onClick}
        disabled={disabled}
        aria-busy={busy || undefined}
        aria-describedby={missingId}
        style={{ ...base, ...look, ...(busy ? { cursor: 'wait' } : {}), ...style }}
      >
        {children}
      </button>
      {disabled && missing && (
        <p id={missingId} style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          {missing}
        </p>
      )}
    </div>
  );
}

/**
 * A time field that fits its card (V13): in a flex row, a time input
 * keeps its own minimum width and spilled out of the card, and some browsers
 * draw it in a monospace font.
 */
export const TIME_INPUT_STYLE: CSSProperties = {
  flex: 1,
  minWidth: 0,
  width: '100%',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  fontVariantNumeric: 'tabular-nums',
};
