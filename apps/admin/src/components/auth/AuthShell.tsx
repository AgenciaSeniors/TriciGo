'use client';

// ============================================================
// The panel's way in: /login, /forgot-password, /reset-password, /sin-acceso and
// /invitacion/[token] share this frame and these controls, so the path looks the
// same from end to end.
//
// Colors come from the panel's theme tokens (globals.css), so the pages follow the
// system's light or dark theme like the rest of the panel. Contrast of every pair is
// measured on the real backgrounds in __tests__/authContrast.test.ts.
// Every control is at least 44 px tall.
// ============================================================

import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { CircleAlert, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

/** A long label (a narrow phone, a longer language) wraps centered instead of overflowing. */
const BUTTON_BASE =
  'inline-flex min-h-11 w-full touch-manipulation cursor-pointer items-center justify-center gap-2.5 rounded-xl px-4 py-2 text-center text-[15px] font-semibold leading-snug transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Google's own light and dark button styles (its branding rules do not allow an orange
 * Google button): near black with light text on the light theme, white with dark text
 * on the dark one. It is the strongest button of the page, so it reads as the main way in.
 */
export const BUTTON_GOOGLE = `${BUTTON_BASE} min-h-12 bg-surface-inverse text-ink-inverse shadow-elev-2 hover:bg-surface-inverse/90`;

/**
 * Brand orange with near-black text: white on #FF4D00 is 3.3:1, black is 5.7:1
 * (Eduardo's decision for TG-57: black text on orange buttons, the brand orange stays).
 */
export const BUTTON_PRIMARY = `${BUTTON_BASE} bg-primary-500 text-neutral-950 shadow-glow-primary hover:bg-primary-600`;

/** An outlined button for the second way in (e-mail and password) and secondary actions. */
export const BUTTON_SECONDARY = `${BUTTON_BASE} border border-ink-subtle/80 bg-transparent text-ink hover:bg-ink/5`;

/** A text button with a 44 px target, for the least important action of a card. */
export const BUTTON_QUIET =
  'inline-flex min-h-11 w-full touch-manipulation cursor-pointer items-center justify-center rounded-xl px-4 text-sm font-medium text-ink-muted transition-colors duration-150 hover:bg-ink/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-60';

/** Orange text that reaches 4.5:1: the darker orange on light, the lighter one on dark. */
export const TEXT_LINK =
  'font-semibold text-primary-700 underline-offset-4 transition-colors hover:underline dark:text-primary-400';

export const LABEL = 'block text-sm font-medium text-ink';

/** 16 px text, so iOS Safari does not zoom into the field. */
export const INPUT =
  'block h-11 w-full rounded-xl border bg-surface px-3.5 text-base text-ink placeholder:text-ink-subtle transition-colors duration-150 focus:border-primary-500 focus:outline-none focus:ring-4 focus:ring-primary-500/15';

const INPUT_BORDER = 'border-ink-subtle/80 hover:border-ink-muted';
const INPUT_BORDER_INVALID = 'border-red-600 dark:border-red-400';

/** Border classes of a field, red when the field is what the error is about. */
export function inputBorder(invalid: boolean): string {
  return invalid ? INPUT_BORDER_INVALID : INPUT_BORDER;
}

export function Spinner() {
  return <LoaderCircle className="h-[18px] w-[18px] shrink-0 animate-spin" aria-hidden="true" />;
}

interface AuthShellProps {
  /** The card's heading (h1). Leave it out when the page draws its own. */
  title?: string;
  description?: ReactNode;
  /** A round icon above the title (a sent e-mail, a saved password). */
  icon?: ReactNode;
  children: ReactNode;
}

export function AuthShell({ title, description, icon, children }: AuthShellProps) {
  const { t } = useTranslation('admin');
  return (
    // overflow-clip: the aurora's ::before sits 1 px outside the box on every side (inset: -1px
    // in globals.css), so every entry page scrolled 1 px sideways on a 360 px phone and 1 px
    // down (TG-46 browser smoke). Clipping keeps the glow inside the page.
    <main className="admin-aurora flex min-h-dvh flex-col items-center overflow-clip px-4 py-10 sm:justify-center sm:py-16">
      <div className="w-full max-w-[420px]">
        <header className="mb-7 flex flex-col items-center text-center">
          {/* Dark wordmark on the light theme, white one on the dark theme. */}
          <img src="/logo-wordmark.png" alt="TriciGo" width={400} height={96} className="h-9 w-auto dark:hidden" />
          <img
            src="/logo-wordmark-white.png"
            alt="TriciGo"
            width={400}
            height={96}
            className="hidden h-9 w-auto dark:block"
          />
          <p className="mt-3 inline-flex items-center gap-2 text-2xs font-semibold uppercase tracking-[0.18em] text-ink-muted">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-primary-500" aria-hidden="true" />
            {t('login.admin_panel')}
          </p>
        </header>

        <section className="admin-card overflow-hidden">
          <div className="h-1 bg-gradient-to-r from-primary-500 via-primary-400 to-primary-600" aria-hidden="true" />
          <div className="p-6 sm:p-8">
            {icon && (
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-500/10 text-primary-700 dark:text-primary-400">
                {icon}
              </div>
            )}
            {title && (
              <h1 className="font-display text-[26px] font-semibold leading-tight tracking-tight text-ink">{title}</h1>
            )}
            {description && <div className="mt-2 text-[15px] leading-relaxed text-ink-muted">{description}</div>}
            <div className={title || description ? 'mt-6 space-y-5' : 'space-y-5'}>{children}</div>
          </div>
        </section>

        <p className="mt-6 text-center text-sm text-ink-muted">
          {t('auth_shell.help_prefix')}{' '}
          <a href="mailto:soporte@tricigo.com" className={TEXT_LINK}>
            {t('auth_shell.help_link')}
          </a>
        </p>
      </div>
    </main>
  );
}

/** A divider with a short text in the middle ("o con tu correo"). */
export function AuthDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3" role="separator" aria-label={label}>
      <span className="h-px flex-1 bg-line-strong" aria-hidden="true" />
      <span className="text-xs font-medium text-ink-muted" aria-hidden="true">
        {label}
      </span>
      <span className="h-px flex-1 bg-line-strong" aria-hidden="true" />
    </div>
  );
}

interface AuthAlertProps {
  id?: string;
  tone?: 'error' | 'info';
  children: ReactNode;
}

/** An error (role="alert", read out at once) or a note (role="status"). */
export function AuthAlert({ id, tone = 'error', children }: AuthAlertProps) {
  const error = tone === 'error';
  return (
    <div
      id={id}
      role={error ? 'alert' : 'status'}
      className={
        error
          ? 'flex items-start gap-2.5 rounded-xl border border-red-600/25 bg-red-500/10 px-3.5 py-3 text-sm leading-relaxed text-red-700 dark:border-red-400/30 dark:text-red-300'
          : 'flex items-start gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-3 text-sm leading-relaxed text-ink-muted'
      }
    >
      {error && <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <div>{children}</div>
    </div>
  );
}

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> {
  id: string;
  label: string;
  invalid?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  /** Shown under the field (a link, a hint). */
  below?: ReactNode;
}

/** A password field with a 44 px show/hide button. */
export function PasswordField({ id, label, invalid = false, inputRef, below, ...input }: PasswordFieldProps) {
  const { t } = useTranslation('admin');
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          {...input}
          id={id}
          ref={inputRef}
          type={shown ? 'text' : 'password'}
          aria-invalid={invalid || undefined}
          className={`${INPUT} ${inputBorder(invalid)} pr-12`}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? t('login.hide_password') : t('login.show_password')}
          aria-controls={id}
          className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-xl text-ink-muted transition-colors hover:text-ink"
        >
          {shown ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
        </button>
      </div>
      {below}
    </div>
  );
}
