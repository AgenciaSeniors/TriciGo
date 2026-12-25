'use client';

// /track/[id] and the shared link while there is no ride to show: reading it, or it could not be read.

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { Wordmark } from '@/components/ui/Wordmark';
import { CloseCircleIcon } from './icons';

export function TrackLoading({ children }: { children: ReactNode }) {
  const { t } = useTranslation('web');
  return (
    <main className="track-page track-state">
      <h1 className="sr-only">{t('track.title', { defaultValue: 'Seguimiento de viaje' })}</h1>
      <Wordmark />
      <p role="status">{children}</p>
    </main>
  );
}

interface TrackUnavailableProps {
  message: string;
  /** Missing when trying again cannot change the answer (a link that expired). */
  onRetry?: () => void;
  retrying?: boolean;
  back: string;
}

export function TrackUnavailable({ message, onRetry, retrying = false, back }: TrackUnavailableProps) {
  const { t } = useTranslation('web');
  return (
    <main className="track-page track-state">
      <h1 className="sr-only">{t('track.title', { defaultValue: 'Seguimiento de viaje' })}</h1>
      <span className="track-state-icon"><CloseCircleIcon size={28} /></span>
      <p role="alert">{message}</p>
      {onRetry && (
        <button type="button" className="track-btn track-btn--primary" onClick={onRetry} disabled={retrying} aria-busy={retrying || undefined}>
          {t('common:retry')}
        </button>
      )}
      <Link href="/" className="track-back-link">{back}</Link>
    </main>
  );
}
