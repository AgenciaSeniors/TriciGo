'use client';

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, X, XCircle } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

type ToastType = 'success' | 'error' | 'warning';

interface Toast {
  id: number;
  type: ToastType;
  message: string;
  durationMs: number;
}

interface ToastContextType {
  /**
   * `durationMs` defaults to the time it takes to read it, 5 s at least; pass more for a message
   * someone has to act on. Returns what takes it away, for a notice that stops being true.
   */
  showToast: (type: ToastType, message: string, durationMs?: number) => () => void;
}

const ToastContext = createContext<ToastContextType>({ showToast: () => () => {} });

export function useToast() {
  return useContext(ToastContext);
}

const LOOK = {
  success: { Icon: CheckCircle2, box: 'border-green-200 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-300' },
  error: { Icon: XCircle, box: 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300' },
  warning: { Icon: AlertTriangle, box: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300' },
};

/** A slow reader takes some 13 characters per second. */
const readingTime = (message: string) => Math.max(5000, message.length * 80);
/** What is left after the pointer or the focus lets go of a notice, at least. */
const AFTER_HOLD_MS = 2000;

function ToastBox({ toast, held, onClose }: { toast: Toast; held: boolean; onClose: (id: number) => void }) {
  const { t } = useTranslation('admin');
  const { id, type, message, durationMs } = toast;
  const left = useRef(durationMs);
  const { Icon, box } = LOOK[type];

  // The time only runs while nobody holds the notices; the timer goes with the notice, so none
  // outlives the provider and sets state after it is gone.
  useEffect(() => {
    if (held) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => onClose(id), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(AFTER_HOLD_MS, left.current - (Date.now() - startedAt));
    };
  }, [held, id, onClose]);

  return (
    <div
      // An error interrupts; «Guardado» waits its turn, in the status region around it.
      role={type === 'success' ? undefined : 'alert'}
      className={`pointer-events-auto flex w-full items-start gap-2.5 rounded-lg border py-1 pl-[12px] pr-[4px] text-sm shadow-elev-3 animate-fade-in ${box}`}
    >
      <Icon className="mt-3 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 py-2.5 [overflow-wrap:anywhere]">{message}</p>
      <button
        type="button"
        onClick={() => onClose(id)}
        aria-label={t('common.dismiss_notice')}
        className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 lg:h-[40px] lg:w-[40px]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * The notices of the panel. They are drawn on <body>, over everything: inside the page they were
 * under an open window's backdrop, so a send that failed with its window open said nothing. They
 * wait while the pointer or the focus is on them, and each has its own ×.
 */
export function AdminToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [held, setHeld] = useState(false);
  // <body> only exists in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const lastId = useRef(0);

  const close = useCallback((id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
    // The × that had the focus is gone with its notice.
    setHeld(false);
  }, []);

  const showToast = useCallback((type: ToastType, message: string, durationMs?: number) => {
    // Not Date.now(): two notices in the same millisecond shared an id, and the first timer took both.
    const toast: Toast = { id: ++lastId.current, type, message, durationMs: durationMs ?? readingTime(message) };
    // The same notice again (a second click, a poll that keeps failing) replaces the first: it is
    // read out once more and does not pile up.
    setToasts((prev) => [...prev.filter((other) => other.type !== type || other.message !== message), toast]);
    return () => close(toast.id);
  }, [close]);

  const context = useMemo(() => ({ showToast }), [showToast]);
  const stack = (list: Toast[]) => list.map((toast) => <ToastBox key={toast.id} toast={toast} held={held} onClose={close} />);

  return (
    <ToastContext.Provider value={context}>
      {children}
      {mounted && createPortal(
        <div
          // dialogFocus.ts lets the focus in here while a window is open.
          data-above-dialogs=""
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className="pointer-events-none fixed right-2 top-[max(1rem,env(safe-area-inset-top))] z-[70] flex max-h-[calc(100dvh-2rem)] w-full flex-col items-end gap-2 overflow-y-auto sm:right-4"
          style={{ maxWidth: 'min(400px, calc(100% - 1rem))' }}
        >
          {stack(toasts.filter((toast) => toast.type !== 'success'))}
          {/* Always here, also empty: a status region is only read out when it was there before its text. */}
          <div role="status" aria-atomic="false" className="flex w-full flex-col gap-2">
            {stack(toasts.filter((toast) => toast.type === 'success'))}
          </div>
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
