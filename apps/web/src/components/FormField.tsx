'use client';

// The pieces of a web form that say what is missing (TG-135).
//
// - FormField: a label, the control, and the error right below it, tied to the
//   control with aria-describedby and aria-invalid. Before, the profile pages
//   said it in an alert() and the field showed nothing.
// - FieldError / FormMessage: an error under a field, or a message under a
//   whole form (a save that failed), read by screen readers when it appears.
// - FormButton: the button of ui/Button, whose disabled state is still readable
//   (the text stays at 4.5:1 or more; opacity 0.6-0.7 left it at about 1.1:1,
//   V08), and that can say why it is disabled, below it.

import type { CSSProperties, ReactNode } from 'react';
import { Button } from './ui/Button';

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

interface FormButtonProps {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  /** Why the button is disabled, shown below it. */
  missing?: string | null;
  /** Used to tie the "missing" text to the button. */
  id?: string;
  busy?: boolean;
}

/** The button that sends a form. While it cannot be pressed it says what is missing. */
export function FormButton({ children, onClick, type = 'button', disabled, missing, id, busy }: FormButtonProps) {
  const missingId = id && missing ? `${id}-missing` : undefined;
  return (
    <div>
      <Button id={id} type={type} look="primary" wide onClick={onClick} disabled={disabled} busy={busy} aria-describedby={missingId}>
        {children}
      </Button>
      {disabled && missing && (
        <p id={missingId} style={{ margin: '0.4rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', textAlign: 'center' }}>
          {missing}
        </p>
      )}
    </div>
  );
}
