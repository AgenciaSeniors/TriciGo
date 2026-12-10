'use client';

import { notificationService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { AudienceConfirmModal } from './AudienceConfirmModal';

interface NotifyAllModalProps {
  /** The notice waiting for confirmation; null keeps the dialog closed. */
  notice: { title: string; body?: string | null } | null;
  /** It opened because the content was just published, not from "Notificar ahora". */
  justPublished: boolean;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

/** The confirmation before notificationService.broadcastToActiveUsers: blog, promotions and announcements. */
export function NotifyAllModal({ notice, justPublished, onConfirm, onCancel }: NotifyAllModalProps) {
  const { t } = useTranslation('admin');
  return (
    <AudienceConfirmModal
      open={notice !== null}
      title={
        justPublished
          ? t('audience_confirm.published_title', { defaultValue: 'Ya se publicó. ¿Quieres avisar ahora?' })
          : t('audience_confirm.notify_title', { defaultValue: 'Enviar notificación' })
      }
      count={() => notificationService.countActiveUsers()}
      describe={(people) =>
        t('audience_confirm.reach_active', {
          defaultValue:
            'Llega como máximo a {{people}}: quienes entraron en los últimos 30 días y tienen las notificaciones activas. No la recibe quien apagó este tipo de avisos. Una vez enviada, no se puede deshacer.',
          people,
        })
      }
      preview={notice ?? undefined}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
