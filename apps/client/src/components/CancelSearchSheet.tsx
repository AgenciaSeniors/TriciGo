import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { useTranslation } from '@tricigo/i18n';

/** Search has no assigned driver and needs no cancellation reason. */
export function CancelSearchSheet({ visible, isLoading, error, onClose, onConfirm }: {
  visible: boolean;
  isLoading: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('rider');
  return (
    <BottomSheet visible={visible} onClose={isLoading ? undefined : onClose}>
      <Text variant="h4" className="mb-3">{t('ride.cancel_search_title')}</Text>
      <Text variant="body" color="secondary" className="mb-5">{t('ride.cancel_search_msg')}</Text>
      {error && (
        <Text variant="bodySmall" color="error" accessibilityRole="alert" className="mb-4">
          {t('ride.cancel_search_error')}
        </Text>
      )}
      <Button title={t('ride.keep_searching')} variant="primary" size="lg" fullWidth
        onPress={onClose} disabled={isLoading} className="mb-2" />
      <Button title={t(isLoading ? 'ride.cancel_search_pending' : 'ride.cancel_search_confirm')} variant="ghost" size="lg" fullWidth
        onPress={onConfirm} loading={isLoading} disabled={isLoading} />
    </BottomSheet>
  );
}
