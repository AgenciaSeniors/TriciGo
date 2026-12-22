'use client';
import React from 'react';
import { useTranslation } from '@tricigo/i18n';

interface AdminErrorBannerProps {
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export function AdminErrorBanner({ message, retryLabel, onRetry, onDismiss }: AdminErrorBannerProps) {
  const { t } = useTranslation('admin');
  const retryText = retryLabel ?? t('common.retry');

  return (
    <div role="alert" className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg py-4 px-3 sm:px-4 mb-4 flex flex-wrap items-center justify-between gap-3 [overflow-wrap:anywhere]">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <span className="text-red-500 dark:text-red-400 text-lg">&#9888;&#65039;</span>
        <p className="text-red-700 dark:text-red-400 text-sm">{message}</p>
      </div>
      {(onRetry || onDismiss) && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {onRetry && (
            <button onClick={onRetry} aria-label={retryText} className="text-sm bg-red-100 dark:bg-red-800/40 hover:bg-red-200 dark:hover:bg-red-800/60 text-red-700 dark:text-red-300 px-3 py-1.5 rounded-md font-medium transition-colors">
              {retryText}
            </button>
          )}
          {onDismiss && (
            <button onClick={onDismiss} aria-label={t('common.dismiss_error')} className="text-red-400 dark:text-red-500 hover:text-red-600 dark:hover:text-red-300 text-lg leading-none">&times;</button>
          )}
        </div>
      )}
    </div>
  );
}
