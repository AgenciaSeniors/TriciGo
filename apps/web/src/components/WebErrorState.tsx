'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { Button } from './ui/Button';
import { StateMessage } from './ui/StateMessage';

/**
 * A list that could not be read (TG-17). It never says the list is empty, and
 * "Reintentar" reads it again. While that runs the button stays in its place,
 * so the focus is not lost. Without a title it says what the app says.
 */
export function WebErrorState({ title, description, onRetry, retrying }: {
  title?: string;
  description?: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const { t } = useTranslation('common');
  return (
    <StateMessage
      tone="error"
      icon="warning"
      title={title ?? t('ui.error_state.title')}
      description={description ?? t('ui.error_state.description')}
    >
      <Button onClick={onRetry} busy={retrying}>{retrying ? t('loading') : t('retry')}</Button>
    </StateMessage>
  );
}
