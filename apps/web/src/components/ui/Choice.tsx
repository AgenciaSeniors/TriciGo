import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './ui.module.css';

interface Option<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/**
 * Options side by side, in more than one line when they do not fit. `label`
 * says what is being chosen: `hidden` when the title above already says it.
 */
export function ChoiceGroup({ label, hidden, fit, children }: {
  label: string;
  hidden?: boolean;
  /** More of them in a line: `three` short words, or the `days` of the week. */
  fit?: 'three' | 'days';
  children: ReactNode;
}) {
  const id = useId();
  const className = fit ? `${styles.choices} ${styles[fit]}` : styles.choices;
  if (hidden) return <div role="group" aria-label={label} className={className}>{children}</div>;
  return (
    <div>
      <p id={id} className={styles.choicesLabel}>{label}</p>
      <div role="group" aria-labelledby={id} className={className}>{children}</div>
    </div>
  );
}

/** A few short options, one of them chosen. */
export function Choices<T extends string>({ label, hidden, options, value, onChange, disabled }: {
  label: string;
  hidden?: boolean;
  options: readonly Option<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <ChoiceGroup label={label} hidden={hidden} fit={options.length === 3 ? 'three' : undefined}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          disabled={disabled}
          className={styles.choice}
          onClick={() => onChange(option.value)}
        >
          {option.icon && <Icon name={option.icon} size={18} />}
          {option.label}
        </button>
      ))}
    </ChoiceGroup>
  );
}

/** The same, and any number of them chosen. `name` says a short label in full to a screen reader. */
export function ManyChoices<T extends string | number>({ label, options, values, onChange, disabled }: {
  label: string;
  options: readonly { value: T; label: string; name?: string }[];
  values: readonly T[];
  onChange: (values: T[]) => void;
  disabled?: boolean;
}) {
  return (
    <ChoiceGroup label={label} fit={options.some((option) => option.name) ? 'days' : undefined}>
      {options.map(({ value, label: text, name }) => {
        const on = values.includes(value);
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            aria-label={name}
            disabled={disabled}
            className={styles.choice}
            onClick={() => onChange(on ? values.filter((v) => v !== value) : [...values, value])}
          >
            {text}
          </button>
        );
      })}
    </ChoiceGroup>
  );
}

/** One option of a List, with a check when it is chosen. For longer options, or when several can be. */
export function ChoiceRow({ title, detail, lang, chosen, onChoose }: {
  title: string;
  detail?: ReactNode;
  /** The language of the title, when it is not the one of the page. */
  lang?: string;
  chosen: boolean;
  onChoose: () => void;
}) {
  return (
    <li className={styles.item}>
      <button type="button" aria-pressed={chosen} className={`${styles.row} ${styles.action}`} onClick={onChoose}>
        <span className={styles.rowText}>
          <span lang={lang} className={styles.rowTitle}>{title}</span>
          {detail && <span className={styles.rowDetail}>{detail}</span>}
        </span>
        {chosen && <Icon name="check" className={styles.rowCheck} />}
      </button>
    </li>
  );
}
