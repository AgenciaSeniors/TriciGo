'use client';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { AdminDialog, DialogButton } from './AdminDialog';

interface AdminConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'default';
  /** Return the promise of what it starts: the window waits for it, and a failed one can be retried. */
  onConfirm: () => void;
  onCancel: () => void;
  inputValue?: string;
  onInputChange?: (val: string) => void;
  inputPlaceholder?: string;
  /** Keeps the confirm button disabled, e.g. until a required reason is long enough. */
  confirmDisabled?: boolean;
}

/** A question before an action. It starts on its way out, so Enter alone never confirms. */
export function AdminConfirmModal({
  open, title, message, confirmLabel, cancelLabel,
  variant = 'default', onConfirm, onCancel, inputValue, onInputChange, inputPlaceholder, confirmDisabled = false
}: AdminConfirmModalProps) {
  const { t } = useTranslation('admin');
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Double-click guard: several money flows (reverse gift, freeze wallet,
  // reward referral) confirm through this modal and aren't idempotent. The
  // confirm button locks after the first click until the modal is reopened.
  const [confirming, setConfirming] = useState(false);
  // Many handlers close the question and then read the list again: that late end belongs to the
  // question it was pressed in, and does not unlock the next one while its own action runs.
  const opening = useRef(0);
  useEffect(() => {
    if (!open) return;
    opening.current += 1;
    setConfirming(false);
  }, [open]);

  return (
    <AdminDialog
      open={open}
      title={title}
      description={message}
      onClose={onCancel}
      // An action on its way cannot be called back: closing the question would say it was.
      busy={confirming}
      initialFocus={cancelRef}
      actions={
        <>
          <DialogButton ref={cancelRef} onClick={onCancel} disabled={confirming}>{cancelLabel ?? t('common.cancel')}</DialogButton>
          <DialogButton
            tone={variant === 'default' ? 'primary' : variant}
            onClick={async () => {
              if (confirming || confirmDisabled) return;
              const pressedIn = opening.current;
              setConfirming(true);
              try {
                // Handlers are usually async; lock while they run and unlock
                // after they settle so a failed action can still be retried.
                await Promise.resolve(onConfirm());
              } finally {
                if (opening.current === pressedIn) setConfirming(false);
              }
            }}
            disabled={confirming || confirmDisabled}
          >
            {confirmLabel ?? t('common.confirm')}
          </DialogButton>
        </>
      }
    >
      {onInputChange && (
        <input
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder={inputPlaceholder}
          aria-label={inputPlaceholder || title}
          className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle sm:text-sm"
        />
      )}
    </AdminDialog>
  );
}
