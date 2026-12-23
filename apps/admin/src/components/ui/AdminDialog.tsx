'use client';

import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type ReactNode, type Ref, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { focusableIn, openWindow, watchDialogs } from './dialogFocus';

const WIDTH = { md: 'max-w-md', lg: 'max-w-xl', xl: 'max-w-2xl' };

interface AdminDialogProps {
  open: boolean;
  /** The visible title, and the name a screen reader gives the window. */
  title: ReactNode;
  /** A short line above the title, e.g. «Operación financiera». */
  eyebrow?: ReactNode;
  /** What happens, or whom it touches: read out together with the title. */
  description?: ReactNode;
  children?: ReactNode;
  /** DialogButtons: the way out first, the action last. */
  actions?: ReactNode;
  onClose: () => void;
  /** Something is on its way: Escape, the backdrop and the × wait until it ends. */
  busy?: boolean;
  /**
   * Where the focus starts. A question starts on its way out, so Enter cannot confirm it by
   * accident; a form starts on its first field. Left out: the first control under the title.
   */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Shows the × at the top. A question does not need it: its way out is always in view. */
  closeButton?: boolean;
  size?: keyof typeof WIDTH;
}

/**
 * The one window of the panel (TG-15): questions, forms and money operations are drawn with it, so
 * the keyboard, the sizes and the order of the buttons are the same everywhere. The keyboard rules
 * live in dialogFocus.ts.
 */
export function AdminDialog({
  open, title, eyebrow, description, children, actions, onClose, busy = false,
  initialFocus, closeButton = false, size = 'md',
}: AdminDialogProps) {
  const { t } = useTranslation('admin');
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // The window renders into document.body, which only exists in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    watchDialogs();
  }, []);

  // Read when they are needed: a page that passes a new onClose on every render (it does each time
  // someone types in the window) must not send the focus back to the start.
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };
  const requestClose = () => {
    if (!latest.current.busy) latest.current.onClose();
  };

  // Something typed here is not lost to a click outside or to one Escape: the window says so, and a
  // second Escape leaves. «Cancelar» and the × are not an accident: they close at once.
  const typed = useRef(false);
  const asked = useRef(false);
  const [warning, setWarning] = useState(false);
  const warn = (on: boolean) => { asked.current = on; setWarning(on); };
  const closeByAccident = (again: boolean) => {
    if (latest.current.busy) return;
    if (!typed.current || (again && asked.current)) requestClose();
    else warn(true);
  };

  const visible = open && mounted;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!visible || !panel) return;
    typed.current = false;
    warn(false);
    const closed = openWindow(panel, () => closeByAccident(true));
    // Without scrolling: a long window opens at its title, not at its buttons.
    const content = contentRef.current;
    const first = initialFocus?.current ?? (content && focusableIn(content)[0]) ?? focusableIn(panel)[0] ?? panel;
    first.focus({ preventScroll: true });
    return closed;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; the rest is read from `latest`
  }, [visible]);

  // Text selected with the mouse and released outside is not a click on the backdrop.
  const pressedInside = useRef(false);

  if (!visible) return null;
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-[12px] sm:p-[16px]"
      onPointerDown={(e) => { pressedInside.current = e.target !== e.currentTarget; }}
      onClick={(e) => {
        // React sends the clicks of a portal to its React parents (a row, a card that is a link).
        e.stopPropagation();
        if (e.target === e.currentTarget && !pressedInside.current) closeByAccident(false);
        pressedInside.current = false;
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        aria-busy={busy || undefined}
        tabIndex={-1}
        onInput={() => { typed.current = true; if (asked.current) warn(false); }}
        className={`my-auto max-h-[calc(100dvh-1.5rem)] w-full ${WIDTH[size]} overflow-y-auto rounded-2xl border border-line bg-surface-elevated p-[16px] text-ink shadow-elev-3 [overflow-wrap:anywhere] focus-visible:outline-none sm:p-6`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <div className="mb-1 font-mono text-2xs font-semibold uppercase tracking-[0.14em] text-ink-subtle">{eyebrow}</div>
            )}
            <h2 id={titleId} className="font-display text-lg font-semibold leading-snug text-ink">{title}</h2>
          </div>
          {closeButton && (
            <button
              type="button"
              onClick={requestClose}
              disabled={busy}
              aria-label={t('common.close')}
              className="-mr-2 -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink disabled:opacity-50"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        {/* Live: a count that arrives late or a refusal shown here is read out too. */}
        {description && (
          <p id={descriptionId} aria-live="polite" className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink-muted">
            {description}
          </p>
        )}
        {children && <div ref={contentRef} className="mt-4">{children}</div>}
        {warning && (
          <p role="alert" className="sticky bottom-0 z-10 mt-4 rounded-lg border border-amber-200 bg-amber-50 px-[12px] py-2.5 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
            {t('common.unsaved_window')}
          </p>
        )}
        {actions && <div className="mt-5 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </div>,
    document.body,
  );
}

const TONE = {
  cancel: 'border border-line-strong bg-surface text-ink hover:bg-surface-sunken',
  // Black on the brand orange (6.3:1): white on it is 3.3:1.
  primary: 'bg-primary-500 text-black hover:bg-primary-400',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  // White on amber-700 passes AA (5.0:1); on amber-500 it did not (2.1:1).
  warning: 'bg-amber-700 text-white hover:bg-amber-800',
};

interface DialogButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: keyof typeof TONE;
  ref?: Ref<HTMLButtonElement>;
}

/** A button of AdminDialog's last row: 44 px high, and it wraps instead of leaving the window. */
export function DialogButton({ tone = 'cancel', className = '', type = 'button', ...rest }: DialogButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 max-w-full grow items-center justify-center gap-1.5 rounded-lg px-[16px] py-2 text-center text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:grow-0 ${TONE[tone]} ${className}`}
      {...rest}
    />
  );
}
