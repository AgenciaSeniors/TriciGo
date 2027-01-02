'use client';

import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

interface AdminErrorBannerProps {
  message: string;
  /** What failed, in bold above the message. Left out when the message already says it. */
  title?: string;
  retryLabel?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
  /** At the top of a card (a table): a strip as wide as the card instead of a box of its own. */
  attached?: boolean;
  /** False when the page already announces the same failure, so a screen reader hears it once (TG-155). */
  announce?: boolean;
}

/** What could not be read or done, and the way to try again. The same on a page and in a table. */
export function AdminErrorBanner({ message, title, retryLabel, onRetry, onDismiss, attached = false, announce = true }: AdminErrorBannerProps) {
  const { t } = useTranslation('admin');
  const retryText = retryLabel ?? t('common.retry');

  return (
    <div
      role={announce ? 'alert' : undefined}
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-red-200 bg-red-50 px-[12px] py-3 text-sm text-red-700 [overflow-wrap:anywhere] dark:border-red-900 dark:bg-red-950/60 dark:text-red-300 sm:px-[16px] ${attached ? 'border-b' : 'mb-4 rounded-lg border'}`}
    >
      <div className="flex min-w-0 flex-[1_1_12rem] items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          {title && title !== message && <p className="font-semibold">{title}</p>}
          <p>{message}</p>
        </div>
      </div>
      {(onRetry || onDismiss) && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-red-100 px-[16px] py-1.5 font-medium transition-colors hover:bg-red-200 dark:bg-red-900/50 dark:hover:bg-red-900 lg:min-h-9"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {retryText}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t('common.dismiss_error')}
              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-red-100 dark:hover:bg-red-900/50 lg:h-[36px] lg:w-[36px]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
