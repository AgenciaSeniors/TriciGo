'use client';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface AdminConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
  inputValue?: string;
  onInputChange?: (val: string) => void;
  inputPlaceholder?: string;
  /** Keeps the confirm button disabled, e.g. until a required reason is long enough. */
  confirmDisabled?: boolean;
}

export function AdminConfirmModal({
  open, title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar',
  variant = 'default', onConfirm, onCancel, inputValue, onInputChange, inputPlaceholder, confirmDisabled = false
}: AdminConfirmModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Double-click guard: several money flows (reverse gift, freeze wallet,
  // reward referral) confirm through this modal and aren't idempotent. The
  // confirm button locks after the first click until the modal is reopened.
  const [confirming, setConfirming] = useState(false);
  // The modal renders into document.body, which only exists in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Escape key handler + auto-focus + reset the double-click guard
  useEffect(() => {
    if (!open || !mounted) return;
    setConfirming(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

      // The portal is a sibling of the panel. Without wrapping at the ends,
      // Tab can reach a background control while the dialog is still open.
      const dialog = cancelRef.current?.closest('[role="dialog"]');
      if (!dialog) return;
      const controls = dialog.querySelectorAll<HTMLElement>('input:enabled, button:enabled');
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) return;
      // During a pending confirmation Chromium can report either the newly
      // disabled button or the body as focused. Only recover our own focus.
      const active = document.activeElement;
      const disabled = dialog.contains(active) && active?.matches(':disabled');
      const lostFocus = active === document.body
        && document.querySelectorAll('[role="dialog"][aria-modal="true"]').length === 1;
      if (!disabled && !lostFocus && active !== (e.shiftKey ? first : last)) return;
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    };
    document.addEventListener('keydown', handleKey);
    cancelRef.current?.focus();
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onCancel, mounted]);

  if (!open || !mounted) return null;
  // White on amber-700 passes AA (5.0:1); on amber-500 it did not (2.1:1).
  const btnColor = variant === 'danger' ? 'bg-red-600 hover:bg-red-700' : variant === 'warning' ? 'bg-amber-700 hover:bg-amber-800' : 'bg-primary-500 hover:bg-primary-600';
  // Portal to <body>: an ancestor with a backdrop-filter, transform or filter becomes the
  // containing block of `position: fixed`. The header has backdrop-blur, so the "En turno"
  // switch's number dialog was clipped to the header's 64 px and could not be used.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" className="bg-white dark:bg-neutral-800 rounded-xl shadow-xl p-4 sm:p-6 [overflow-wrap:anywhere] max-w-md w-full my-auto max-h-[90dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <h3 id="confirm-modal-title" className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 mb-2">{title}</h3>
        <p className="whitespace-pre-line text-sm text-neutral-600 dark:text-neutral-400 mb-4">{message}</p>
        {onInputChange && (
          <input value={inputValue} onChange={e => onInputChange(e.target.value)} placeholder={inputPlaceholder} aria-label={inputPlaceholder || 'Confirmation input'}
            className="w-full border border-neutral-300 dark:border-neutral-600 rounded-lg px-3 py-2 mb-4 text-sm bg-white dark:bg-neutral-700 text-neutral-900 dark:text-neutral-100" />
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button ref={cancelRef} onClick={onCancel} className="max-w-full px-4 py-2 text-sm rounded-lg border border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-300 hover:bg-surface-sunken">{cancelLabel}</button>
          <button
            onClick={async () => {
              if (confirming || confirmDisabled) return;
              setConfirming(true);
              try {
                // Handlers are usually async; lock while they run and unlock
                // after they settle so a failed action can still be retried.
                await Promise.resolve(onConfirm());
              } finally {
                setConfirming(false);
              }
            }}
            disabled={confirming || confirmDisabled}
            className={`max-w-full px-4 py-2 text-sm rounded-lg text-white font-medium disabled:opacity-60 disabled:cursor-not-allowed ${btnColor}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
