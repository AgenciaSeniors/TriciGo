'use client';

// A confirmation the web shows instead of the browser's confirm() (TG-135).
//
// window.confirm() blocks the page, ignores the site's theme and language for
// its buttons ("OK" / "Aceptar"), and cannot say what happens next. This is a
// role="alertdialog": focus goes to Cancel (the safe answer), Tab stays inside,
// Escape and the backdrop cancel, and focus goes back to what opened it.
//
// useConfirmDialog() keeps the call sites as short as confirm() was:
//   const { confirm, dialog } = useConfirmDialog();
//   if (!(await confirm({ title, confirmLabel }))) return;
//   ...
//   return <>{dialog}...</>;

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@tricigo/i18n/web';

export interface ConfirmOptions {
  title: string;
  /** What happens if the person confirms. */
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Red confirm button, for something that cannot be undone. */
  destructive?: boolean;
}

interface ConfirmDialogProps extends ConfirmOptions {
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ConfirmDialog({ title, message, confirmLabel, cancelLabel, destructive, onConfirm, onCancel }: ConfirmDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const messageId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => {
      if (before && document.contains(before)) before.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancelRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const button = {
    flex: '1 1 8rem',
    overflowWrap: 'anywhere',
    minHeight: 44,
    // Keep a focused button visible if the web font finishes loading after focus.
    scrollMarginBottom: '4rem',
    padding: '0.75rem min(1rem, 4vw)',
    borderRadius: '0.75rem',
    fontFamily: 'inherit',
    fontSize: '0.95rem',
    fontWeight: 600,
    cursor: 'pointer',
  } as const;

  // In <body>: an ancestor with a transform or backdrop-filter (the ride
  // panel of /track) would trap a position: fixed dialog inside it.
  return createPortal(
    <div
      data-confirm-dialog=""
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'min(1rem, 4vmin)',
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? messageId : undefined}
        style={{
          width: '100%', maxWidth: 400, maxHeight: '100%',
          overflowY: 'auto', overflowWrap: 'anywhere',
          background: 'var(--bg-card)', color: 'var(--text-primary)',
          borderRadius: '1rem', padding: 'min(1.5rem, 6vmin)',
          boxShadow: '0 12px 40px rgba(0,0,0,0.25)',
        }}
      >
        <h2 id={titleId} style={{ fontSize: '1.1rem', fontWeight: 700, margin: '0 0 0.5rem' }}>{title}</h2>
        {message && (
          <p id={messageId} style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 1.25rem', lineHeight: 1.5 }}>
            {message}
          </p>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: message ? 0 : '1rem' }}>
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            style={{ ...button, background: 'transparent', color: 'var(--text-primary)', border: '1px solid var(--border)' }}
          >
            {cancelLabel ?? t('cancel', { defaultValue: 'Cancelar' })}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            style={{
              ...button,
              border: 'none',
              // #dc2626 with white text is 4.8:1, the red of the ride cancel dialog;
              // the orange takes --on-primary (TG-57).
              color: destructive ? '#fff' : 'var(--on-primary)',
              background: destructive ? '#dc2626' : 'var(--primary)',
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** confirm() as a promise, with the dialog to render. */
export function useConfirmDialog(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode; isOpen: boolean } {
  const [pending, setPending] = useState<ConfirmOptions | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmOptions) => {
    // A second question answers the first one with "no".
    resolveRef.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
      setPending(options);
    });
  }, []);

  const answer = useCallback((ok: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setPending(null);
    resolve?.(ok);
  }, []);

  // A page that unmounts with the question open answers "no".
  useEffect(() => () => resolveRef.current?.(false), []);

  const dialog = pending ? (
    <ConfirmDialog
      title={pending.title}
      message={pending.message}
      confirmLabel={pending.confirmLabel}
      cancelLabel={pending.cancelLabel}
      destructive={pending.destructive}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  ) : null;

  return { confirm, dialog, isOpen: pending !== null };
}
