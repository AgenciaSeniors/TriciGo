'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { AdminConfirmModal } from './AdminConfirmModal';

interface AudienceConfirmModalProps {
  open: boolean;
  title: string;
  /** How many people this send reaches now; null when the server cannot count them. */
  count: () => Promise<number | null>;
  /** Who those people are. `people` is already written out: "1 persona", "1,862 personas". */
  describe: (people: string) => string;
  preview?: { title: string; body?: string | null };
  confirmLabel?: string;
  cancelLabel?: string;
  /** A send for later may reach people even if the group is empty today. */
  allowEmpty?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

type Reach = { state: 'counting' } | { state: 'known'; n: number } | { state: 'unknown' };

/**
 * The confirmation every mass send goes through (TG-140): it counts the people when it opens, says
 * the number and only then lets you send. If the count fails it says so and still lets you send:
 * a missing count must not block an urgent notice.
 */
export function AudienceConfirmModal({
  open,
  title,
  count,
  describe,
  preview,
  confirmLabel,
  cancelLabel,
  allowEmpty = false,
  onConfirm,
  onCancel,
}: AudienceConfirmModalProps) {
  const { t } = useTranslation('admin');
  const [reach, setReach] = useState<Reach>({ state: 'counting' });
  const [sending, setSending] = useState(false);
  const countRef = useRef(count);
  countRef.current = count;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  const sendingRef = useRef(false);
  // The end of a send belongs to the opening it was pressed in, not to the next one.
  const opening = useRef(0);

  useEffect(() => {
    if (!open) return;
    opening.current += 1;
    sendingRef.current = false;
    setSending(false);
    let stale = false;
    setReach({ state: 'counting' });
    void (async () => {
      let n: number | null = null;
      try {
        n = await countRef.current();
      } catch {
        n = null;
      }
      if (!stale) setReach(n === null ? { state: 'unknown' } : { state: 'known', n });
    })();
    return () => {
      stale = true;
    };
  }, [open]);

  // It does nothing while the send is on its way: closing then would look like it was canceled.
  const cancel = useCallback(() => {
    if (!sendingRef.current) cancelRef.current();
  }, []);

  const people =
    reach.state !== 'known'
      ? null
      : reach.n === 1
        ? t('audience_confirm.one_person', { defaultValue: '1 persona' })
        : t('audience_confirm.n_people', { defaultValue: '{{n}} personas', n: reach.n.toLocaleString('es-CU') });

  const lines: string[] = [];
  if (reach.state === 'counting') {
    lines.push(t('audience_confirm.counting', { defaultValue: 'Calculando a cuántas personas llega…' }));
  } else if (reach.state === 'unknown') {
    lines.push(t('audience_confirm.unknown', { defaultValue: 'No pudimos calcular a cuántas personas llega. Si sigues, se envía igual.' }));
  } else if (reach.n === 0) {
    lines.push(t('audience_confirm.nobody', { defaultValue: 'Ahora mismo no llega a nadie.' }));
  } else if (people) {
    lines.push(describe(people));
  }
  if (preview) {
    lines.push('');
    lines.push(t('audience_confirm.preview_title', { defaultValue: 'Título: «{{title}}»', title: preview.title }));
    if (preview.body) {
      lines.push(t('audience_confirm.preview_body', { defaultValue: 'Mensaje: «{{body}}»', body: preview.body }));
    }
  }

  const label = sending
    ? t('audience_confirm.sending', { defaultValue: 'Enviando…' })
    : confirmLabel ??
      (people && reach.state === 'known' && reach.n > 0
        ? t('audience_confirm.send_to', { defaultValue: 'Enviar a {{people}}', people })
        : t('audience_confirm.send', { defaultValue: 'Enviar' }));

  return (
    <AdminConfirmModal
      open={open}
      title={title}
      message={lines.join('\n')}
      variant="warning"
      confirmLabel={label}
      cancelLabel={cancelLabel ?? t('audience_confirm.cancel', { defaultValue: 'No enviar' })}
      confirmDisabled={sending || reach.state === 'counting' || (reach.state === 'known' && reach.n === 0 && !allowEmpty)}
      onConfirm={async () => {
        if (sendingRef.current) return;
        const pressedIn = opening.current;
        sendingRef.current = true;
        setSending(true);
        try {
          await onConfirm();
        } finally {
          if (opening.current === pressedIn) {
            sendingRef.current = false;
            setSending(false);
          }
        }
      }}
      onCancel={cancel}
    />
  );
}
