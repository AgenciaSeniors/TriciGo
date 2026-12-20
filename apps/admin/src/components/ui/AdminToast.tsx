'use client';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

type ToastType = 'success' | 'error' | 'warning';

interface Toast {
  id: number;
  type: ToastType;
  message: string;
}

interface ToastContextType {
  /** `durationMs` defaults to 5 s; pass more for a message someone has to act on. */
  showToast: (type: ToastType, message: string, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextType>({ showToast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

export function AdminToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const lastId = useRef(0);
  // Each toast's timer, so none outlives the provider and sets state after it is gone.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);

  const showToast = useCallback((type: ToastType, message: string, durationMs = 5000) => {
    // Not Date.now(): two toasts in the same millisecond shared an id, and the first timer took both.
    const id = ++lastId.current;
    setToasts(prev => [...prev, { id, type, message }]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setToasts(prev => prev.filter(t => t.id !== id));
    }, durationMs);
    timers.current.add(timer);
  }, []);

  const colors = {
    success: 'bg-green-50 border-green-200 text-green-700',
    error: 'bg-red-50 border-red-200 text-red-700',
    warning: 'bg-amber-50 border-amber-200 text-amber-700',
  };
  const icons = { success: '\u2713', error: '\u2715', warning: '\u26A0' };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed top-4 right-2 sm:right-4 z-50 flex flex-col gap-2" style={{ maxWidth: 'min(400px, calc(100% - 1rem))' }}>
        {toasts.map(t => (
          <div key={t.id} role="alert" aria-live="assertive" className={`${colors[t.type]} border rounded-lg px-2 sm:px-4 py-3 shadow-lg sm:flex sm:items-center sm:gap-2 text-sm animate-in slide-in-from-right`}>
            <span className="font-bold">{icons[t.type]}</span>{' '}
            <span className="[overflow-wrap:anywhere]">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
