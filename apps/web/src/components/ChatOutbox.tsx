'use client';

/**
 * Sends the chat messages written without a connection from any page (TG-471):
 * when the site opens with a session, when the connection returns and when the
 * tab comes back to the front. Before, only the open chat did it.
 *
 * A message the server will never take, because the ride ended meanwhile, is
 * said here with a link to its chat. With that chat open, the chat says it.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { AppError, type QueuedChatMessage } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { useAuth } from '@/app/providers';
import { chatQueue } from '@/lib/chatOutbox';
import { NOTICE_GAP, useFloatingNotice } from '@/lib/floatingNotice';

const box: CSSProperties = {
  maxWidth: 560,
  padding: '1rem 1.1rem',
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  border: '1px solid var(--border)',
  borderRadius: '0.9rem',
};
const floating: CSSProperties = {
  position: 'fixed',
  left: NOTICE_GAP,
  right: NOTICE_GAP,
  bottom: NOTICE_GAP,
  zIndex: 9000,
  margin: '0 auto',
  maxHeight: `calc(100dvh - ${2 * NOTICE_GAP}px)`,
  overflowY: 'auto',
  boxShadow: 'var(--shadow-elevated)',
};
const inThePage: CSSProperties = { width: `calc(100% - ${2 * NOTICE_GAP}px)`, margin: `${NOTICE_GAP}px auto` };
const action: CSSProperties = {
  flex: '1 1 auto',
  minHeight: 44,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '0.6rem 1.1rem',
  borderRadius: '0.6rem',
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--text-primary)',
  fontFamily: 'inherit',
  fontSize: '0.85rem',
  fontWeight: 600,
  textDecoration: 'none',
  cursor: 'pointer',
};

export function ChatOutbox() {
  const { t } = useTranslation('web');
  const { user } = useAuth();
  const userId = user?.id;
  const [notSent, setNotSent] = useState<{ items: QueuedChatMessage[]; closed: boolean } | null>(null);
  const ref = useRef<HTMLElement>(null);
  const floats = useFloatingNotice(ref, notSent !== null);

  useEffect(() => {
    if (!userId) return;
    const stop = chatQueue.start(userId);
    const send = () => {
      if (navigator.onLine && document.visibilityState === 'visible') void chatQueue.drain();
    };
    // The event itself says there is a connection.
    const online = () => { void chatQueue.drain(); };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', send);
    const stopObserving = chatQueue.observe((item, message, reason) => {
      // Never quote another account's message.
      if (message || item.senderId !== userId || chatQueue.isWatched(item.rideId)) return;
      const closed = reason instanceof AppError && reason.code === 'CHAT_CLOSED';
      setNotSent((prev) => ({ items: [...(prev?.items ?? []), item], closed }));
    });
    return () => {
      stop();
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', send);
      stopObserving();
      // It quotes this account's message: whoever signs in next must not read it.
      setNotSent(null);
    };
  }, [userId]);

  if (!notSent) return null;
  const last = notSent.items[notSent.items.length - 1]!;
  const close = () => setNotSent(null);
  return (
    <section ref={ref} role="alert" data-testid="chat-not-sent" style={{ ...box, ...(floats ? floating : inThePage) }}>
      <p style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.35rem', overflowWrap: 'anywhere' }}>
        {notSent.items.length === 1
          ? t('chat.not_sent', { message: last.body, defaultValue: 'No se envió: «{{message}}»' })
          : t('chat.not_sent_count', { count: notSent.items.length, defaultValue: 'No se enviaron {{count}} mensajes' })}
      </p>
      {notSent.closed && (
        <p style={{ fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
          {t('chat.not_sent_closed', { defaultValue: 'El chat ya se cerró.' })}
        </p>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
        <button type="button" onClick={close} style={action}>
          {t('chat.not_sent_dismiss', { defaultValue: 'Cerrar' })}
        </button>
        <Link
          href={`/chat/${last.rideId}`}
          onClick={close}
          style={{ ...action, border: 'none', background: 'var(--primary)', color: 'var(--on-primary)', fontWeight: 700 }}
        >
          {t('chat.not_sent_open', { defaultValue: 'Abrir el chat' })}
        </Link>
      </div>
    </section>
  );
}
