'use client';

import { useId } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { Button } from './ui/Button';
import { CardMessage, StateMessage } from './ui/StateMessage';

/**
 * A list that could not be read (TG-17). It never says the list is empty, and
 * "Reintentar" reads it again. While that runs the button stays in its place,
 * so the focus is not lost. Without a title it says what the app says.
 * `compact` is for one part of a page whose other parts still work.
 */
export function WebErrorState({ title, description, compact, onRetry, retrying }: {
  title?: string;
  description?: string;
  compact?: boolean;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const { t } = useTranslation('common');
  // A page can have several: each "Reintentar" says what it reads again.
  const id = useId();
  const button = <Button small={compact} onClick={onRetry} busy={retrying} aria-describedby={compact ? id : undefined}>{retrying ? t('loading') : t('retry')}</Button>;
  if (compact) return <CardMessage tone="error" action={button}><span id={id}>{title ?? t('ui.error_state.title')}</span></CardMessage>;
  return (
    <StateMessage
      tone="error"
      icon="warning"
      title={title ?? t('ui.error_state.title')}
      description={description ?? t('ui.error_state.description')}
    >
      {button}
    </StateMessage>
  );
}
