import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { FormField, type FieldControlProps } from '@/components/FormField';
import styles from './ui.module.css';

interface FieldProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

type Own<E> = Omit<E, 'id' | 'className' | 'style'>;

/** The ids of the hint and the error, and of what the page says about the field elsewhere. */
const described = (control: FieldControlProps, also?: string) =>
  [control['aria-describedby'], also].filter(Boolean).join(' ') || undefined;

/** A label, its field, and under it what helps and what is wrong. 48px tall, 16px text: iPhone zooms a smaller one. */
export function TextField({ id, label, hint, error, ref, 'aria-describedby': also, ...input }: FieldProps & Own<InputHTMLAttributes<HTMLInputElement>> & {
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(control) => <input {...input} {...control} aria-describedby={described(control, also)} ref={ref} className={`input-base ${styles.input}`} />}
    </FormField>
  );
}

export function TextArea({ id, label, hint, error, ...area }: FieldProps & Own<TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(control) => <textarea rows={4} {...area} {...control} className={`input-base ${styles.input}`} />}
    </FormField>
  );
}

export function SelectField({ id, label, hint, error, children, ...select }: FieldProps & Own<SelectHTMLAttributes<HTMLSelectElement>>) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(control) => <select {...select} {...control} className={`input-base ${styles.input}`}>{children}</select>}
    </FormField>
  );
}

/** Two short fields side by side, one under the other when they do not fit. */
export function FieldPair({ children }: { children: ReactNode }) {
  return <div className={styles.fieldPair}>{children}</div>;
}

/** A box to check, 44px tall with its text. `name` is what a reader hears, for one of many with the same text. */
export function CheckField({ id, label, name, checked, onChange }: { id: string; label: string; name?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label htmlFor={id} className={styles.check}>
      <input id={id} type="checkbox" aria-label={name} checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 22, height: 22, flexShrink: 0, background: 'var(--bg-card)', color: 'var(--text-primary)', accentColor: 'var(--primary)' }} />
      <span>{label}</span>
    </label>
  );
}

/** The fields of a form and its buttons, one distance apart. */
export function Fields({ children }: { children: ReactNode }) {
  return <div className={styles.fields}>{children}</div>;
}
