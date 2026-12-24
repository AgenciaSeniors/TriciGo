'use client';

import { useId, type InputHTMLAttributes, type Ref } from 'react';

interface DialogFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  label: string;
  onChange: (value: string) => void;
  /** What the value does, when its name does not say it. */
  hint?: string;
  /** Why it cannot be saved: read out with the field. */
  error?: string;
  ref?: Ref<HTMLInputElement>;
}

/** A text or number field of a window: its name above, the reason of a refusal below, 44 px high. */
export function DialogField({ label, hint, error, onChange, className = '', ...input }: DialogFieldProps) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
      <input
        id={id}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`min-h-11 w-full min-w-0 rounded-lg border bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm ${
          error ? 'border-red-600 dark:border-red-400' : 'border-line-strong'
        }`}
        {...input}
      />
      {hint && <p id={`${id}-hint`} className="text-xs text-ink-muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-xs font-medium text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}
