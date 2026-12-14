'use client';

/**
 * In-ride chat page (web).
 *
 * Refactored to use the shared `useChat()` hook which:
 *   - Reads from the correct `ride_messages` table (the previous
 *     implementation was reading from `chat_messages`, which doesn't
 *     exist in the database — chat was effectively broken on web).
 *   - Adds polling fallback every 8s for when Supabase realtime drops.
 *   - Adds typing indicators (broadcast).
 *   - Adds an offline outgoing queue persisted to localStorage that
 *     drains automatically on `online` event.
 *
 * Mirrors mobile `apps/client/app/chat/[rideId].tsx`.
 */
import { useRidePageSession } from '@/hooks/useRidePageSession';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { getSupabaseClient, rideService, chatService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { getQuickRepliesForRole, cubaTimeZone, isRideChatOpen, shouldRefreshRideChatStatus } from '@tricigo/utils';
import { useChat } from '@/hooks/useChat';
import { DriverSafetyActions } from '@/components/DriverSafetyActions';
import { redirectToLogin } from '@/lib/loginReturn';
import { messageMetaOpacity } from './messageMeta';

const MAX_CHARS = 500;
const CHAR_WARN = 400;

export default function ChatPage() {
  const { rideId } = useParams<{ rideId: string }>();
  const session = useRidePageSession();
  return <RideChat key={rideId + '/' + (session.userId ?? '')} rideId={rideId} {...session} />;
}

function RideChat({ rideId, userId, authLoading }: {
  rideId: string;
  userId: string | null;
  authLoading: boolean;
}) {
  const router = useRouter();
  const { t } = useTranslation();

  // The driver's first name; until it loads, the header says "Conductor".
  const [driverName, setDriverName] = useState<string | null>(null);
  const [driverSubtitle, setDriverSubtitle] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [rideStatus, setRideStatus] = useState<string | null>(null);
  // Block/report the driver (TG-18, as the app's chat menu): the driver's
  // users.id, and the ride's rider, who is the only one who may use it.
  const [driverUserId, setDriverUserId] = useState<string | null>(null);
  const [rideCustomerId, setRideCustomerId] = useState<string | null>(null);

  // Connectivity banner (parity con el banner offline del chat móvil).
  useEffect(() => {
    setIsOnline(navigator.onLine);
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // After the pickup "Ya salgo" and "Espera un momento" make no sense (QA R8-08).
  const quickReplies = getQuickRepliesForRole('rider', rideStatus);

  // The server refuses a message outside these statuses (chat_closed, 00653):
  // no field to write in then. An unknown status keeps it, as before.
  const chatClosed = rideStatus != null && !isRideChatOpen(rideStatus);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Auth guard
  useEffect(() => {
    if (!authLoading && !userId) redirectToLogin(router);
  }, [authLoading, userId, router]);

  // Driver header lookup — name + vehicle/plate (parity con el header del chat
  // móvil, que muestra nombre + marca/modelo/placa). Reusa getRideWithDriver
  // (misma fuente que /track) en vez de un join crudo a medias.
  useEffect(() => {
    if (!rideId) return;
    let cancelled = false;
    (async () => {
      try {
        const ride = await rideService.getRideWithDriver(rideId);
        if (cancelled || !ride) return;
        setRideStatus(ride.status);
        setDriverUserId(ride.driver_user_id);
        setRideCustomerId(ride.customer_id);
        if (ride.driver_name) setDriverName(ride.driver_name.split(' ')[0] || ride.driver_name);
        const veh = [
          ride.vehicle_make,
          ride.vehicle_model,
          ride.vehicle_plate ? `· ${ride.vehicle_plate}` : null,
        ].filter(Boolean).join(' ');
        if (veh) setDriverSubtitle(veh);
      } catch {
        /* fallback to default driverName */
      }
    })();
    return () => { cancelled = true; };
  }, [rideId]);

  // The ride moves on while the chat is open (the driver picks the rider up):
  // read its status again every 20 s until it closes. While the status is
  // still unknown (the first read failed) it keeps trying. Only the status
  // column: the full getRideWithDriver also fetches the driver's phone.
  useEffect(() => {
    if (!rideId || !(rideStatus === 'searching' || shouldRefreshRideChatStatus(rideStatus))) return;
    let cancelled = false;
    const timer = setInterval(() => {
      getSupabaseClient()
        .from('rides')
        .select('status')
        .eq('id', rideId)
        .maybeSingle()
        .then(({ data }) => {
          if (!cancelled && data?.status) setRideStatus(data.status as string);
        }, () => { /* keep the last known status */ });
    }, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [rideId, rideStatus]);

  const { messages, loading, remoteTyping, remotePresent, sendMessage, notifyTyping, sendError } = useChat(rideId, userId);

  // Opening the chat IS reading it: stamp read_at server-side (00516), which
  // clears this rider's unread badge AND turns the driver's bubbles
  // double-checked. Re-runs as messages arrive so a conversation read live
  // does not leave its last line unread.
  //
  // Replaces the localStorage "last read" timestamp, which only this browser
  // could see.
  useEffect(() => {
    if (!rideId) return;
    chatService.markRead(rideId).catch(() => { /* best-effort */ });
  }, [rideId, messages.length]);

  // Auto-scroll to bottom on new messages OR typing toggle
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, remoteTyping]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || !userId || !rideId || sending) return;
    setSending(true);
    const content = text.trim().slice(0, MAX_CHARS);
    setText('');
    try {
      await sendMessage(content);
    } finally {
      setSending(false);
    }
  }

  // The message a quick reply sends: the Cuban driver reads it, so it stays in
  // Spanish whatever the page's language. The chip shows it translated.
  const QUICK_REPLY_MESSAGES: Record<string, string> = {
    five_more_min: '5 minutos más',
    on_my_way: 'Voy en camino',
    wait_please: 'Espérame por favor',
    thank_you: '¡Gracias!',
  };
  const QUICK_REPLY_LABELS: Record<string, string> = {
    five_more_min: t('web:chat.quick_five_more_min', { defaultValue: '5 minutos más' }),
    on_my_way: t('web:chat.quick_on_my_way', { defaultValue: 'Voy en camino' }),
    wait_please: t('web:chat.quick_wait_please', { defaultValue: 'Espérame por favor' }),
    thank_you: t('web:chat.quick_thank_you', { defaultValue: '¡Gracias!' }),
  };

  async function sendQuick(key: string) {
    if (!userId || !rideId || sending) return;
    const body = QUICK_REPLY_MESSAGES[key] ?? key;
    setSending(true);
    try {
      await sendMessage(body);
    } finally {
      setSending(false);
    }
  }

  // Auth gate — redirect handled in useEffect, show loading meanwhile
  if (authLoading || !userId) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
        <div style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.5rem' }}>
            Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
          </div>
          <p style={{ fontSize: '0.875rem' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
        </div>
      </div>
    );
  }

  return (
    <main style={{ maxWidth: 600, margin: '0 auto', display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        padding: '1rem',
        borderBottom: '1px solid var(--border-light)',
        background: 'var(--bg-card)',
      }}>
        <Link href={!rideStatus ? '/rides' : chatClosed && rideStatus !== 'searching' ? `/rides/${rideId}` : `/track/${rideId}`} aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <div>
          <h1 style={{ fontSize: '1rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>{driverName ?? t('web:track.driver', { defaultValue: 'Conductor' })}</h1>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>
            {/* Presence replaces the static subtitle only while the driver
                actually has this chat open — and says exactly that, not the
                broader "online" the app cannot know. Absent, the subtitle
                falls back to identity info, which is what the rider needs to
                confirm they are messaging the right person. */}
            {remotePresent
              ? t('chat.in_chat', { defaultValue: 'El conductor está en el chat' })
              : driverSubtitle ?? t('web.chat_ride', { defaultValue: 'Chat del viaje' })}
          </p>
        </div>
        {driverUserId && rideId && rideCustomerId === userId && (
          <DriverSafetyActions rideId={rideId} reporterId={userId} driverUserId={driverUserId} origin="chat" />
        )}
      </div>

      {/* Messages */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '1rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.5rem',
      }}>
        {loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3rem', gap: '0.75rem' }}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}>
              <path d="M21 12a9 9 0 1 1-6.219-8.56" strokeLinecap="round" />
            </svg>
            <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem' }}>
              {t('web.loading_messages', { defaultValue: 'Cargando mensajes...' })}
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
            <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem' }}>
              {chatClosed
                ? (rideStatus === 'searching' ? null : t('rider:chat.no_messages_closed'))
                : t('web.no_messages', { defaultValue: 'No hay mensajes aún. Envía el primero.' })}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.sender_id === userId;
            const isPending = !!msg._pending;
            return (
              <div
                key={msg.id}
                style={{
                  display: 'flex',
                  justifyContent: isMine ? 'flex-end' : 'flex-start',
                }}
              >
                <div
                  style={{
                    maxWidth: '70%',
                    padding: '0.75rem 1rem',
                    borderRadius: isMine ? '1rem 1rem 0.25rem 1rem' : '1rem 1rem 1rem 0.25rem',
                    background: isMine ? 'var(--primary)' : 'var(--bg-card)',
                    color: isMine ? 'var(--on-primary)' : 'var(--text-primary)',
                    border: isMine ? 'none' : '1px solid var(--border-light)',
                    opacity: isPending ? 0.6 : 1,
                  }}
                >
                  <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.4 }}>{msg.body}</p>
                  <p style={{
                    margin: '0.25rem 0 0',
                    fontSize: '0.7rem',
                    opacity: messageMetaOpacity(isMine),
                    textAlign: 'right',
                  }}>
                    {isPending
                      ? t('web.message_pending', { defaultValue: 'Pendiente · sin red' })
                      : new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(msg.created_at) })}
                    {/* Read state, own messages only — a check mark on the
                        driver's own line would mean nothing to the rider.
                        ✓ sent · ✓✓ the driver opened the chat (read_at, 00516).
                        Parity with both mobile apps. */}
                    {isMine && !isPending && (
                      <span
                        aria-label={msg.read_at
                          ? t('chat.message_read', { defaultValue: 'Leído' })
                          : t('chat.message_sent', { defaultValue: 'Enviado' })}
                        style={{ marginLeft: '0.35rem' }}
                      >
                        {msg.read_at ? '✓✓' : '✓'}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            );
          })
        )}

        {/* Typing indicator (the other party) — only visible when actively typing */}
        {remoteTyping && (
          <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
            <div
              style={{
                padding: '0.5rem 0.875rem',
                borderRadius: '1rem 1rem 1rem 0.25rem',
                background: 'var(--bg-card)',
                color: 'var(--text-tertiary)',
                border: '1px solid var(--border-light)',
                fontSize: '0.875rem',
                fontStyle: 'italic',
              }}
              aria-live="polite"
            >
              {t('web.typing', { defaultValue: 'escribiendo…' })}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {chatClosed ? (
        <p role="status" style={{ margin: 0, padding: '1rem', textAlign: 'center', fontSize: '0.875rem', color: 'var(--text-secondary)', background: 'var(--bg-card)', borderTop: '1px solid var(--border-light)' }}>
          {rideStatus === 'searching' ? t('rider:chat.not_open_yet') : t('rider:chat.closed')}
        </p>
      ) : (<>
      {/* Offline banner — honest about manual retry (parity con chat móvil) */}
      {!isOnline && (
        <div style={{ padding: '0.5rem 1rem', background: 'rgba(245,158,11,0.12)', color: '#b45309', fontSize: '0.8rem', textAlign: 'center', borderTop: '1px solid rgba(245,158,11,0.3)' }}>
          {t('web.chat_offline', { defaultValue: 'Sin conexión — los mensajes se enviarán al reconectar.' })}
        </div>
      )}

      {/* Quick replies — visible cuando el input está vacío */}
      {!text.trim() && quickReplies.length > 0 && (
        <div style={{ display: 'flex', gap: '0.4rem', padding: '0.5rem 1rem 0', overflowX: 'auto', background: 'var(--bg-card)' }}>
          {quickReplies.map((qr) => (
            <button
              key={qr.key}
              type="button"
              disabled={sending}
              onClick={() => sendQuick(qr.key)}
              style={{
                whiteSpace: 'nowrap', padding: '0.4rem 0.8rem', borderRadius: '999px',
                border: '1px solid var(--border)', background: 'var(--bg-page)',
                color: 'var(--text-secondary)', fontSize: '0.8rem', cursor: sending ? 'not-allowed' : 'pointer', flexShrink: 0,
              }}
            >
              {QUICK_REPLY_LABELS[qr.key] ?? qr.key}
            </button>
          ))}
        </div>
      )}

      {/* Char counter — near limit */}
      {text.length >= CHAR_WARN && (
        <div style={{ padding: '0.25rem 1rem 0', textAlign: 'right', fontSize: '0.7rem', color: text.length >= MAX_CHARS ? 'var(--error, #dc2626)' : 'var(--text-tertiary)', background: 'var(--bg-card)' }}>
          {text.length}/{MAX_CHARS}
        </div>
      )}

      {sendError && (
        <div role="alert" style={{ padding: '0.5rem 1rem', fontSize: '0.8rem', color: 'var(--error, #dc2626)', background: 'var(--bg-card)' }}>
          {sendError}
        </div>
      )}

      {/* Input */}
      <form
        onSubmit={handleSend}
        style={{
          display: 'flex',
          gap: '0.5rem',
          padding: '0.75rem 1rem',
          borderTop: '1px solid var(--border-light)',
          background: 'var(--bg-card)',
        }}
      >
        <input
          type="text"
          value={text}
          maxLength={MAX_CHARS}
          onChange={(e) => {
            setText(e.target.value.slice(0, MAX_CHARS));
            // Notify typing on every keystroke; the hook debounces
            // broadcasts to once every 2s so we don't spam the channel.
            notifyTyping();
          }}
          placeholder={t('web.type_message', { defaultValue: 'Escribe un mensaje...' })}
          aria-label={t('type_message', { defaultValue: 'Escribe un mensaje...' })}
          style={{
            flex: 1,
            padding: '0.75rem 1rem',
            borderRadius: '1.5rem',
            border: '1px solid var(--border)',
            background: 'var(--bg-page)',
            color: 'var(--text-primary)',
            fontSize: '0.9rem',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          aria-label={t('send', { defaultValue: 'Enviar' })}
          style={{
            width: 44,
            height: 44,
            borderRadius: '50%',
            border: 'none',
            background: text.trim() ? 'var(--primary)' : 'var(--border)',
            color: text.trim() ? 'var(--on-primary)' : 'white',
            cursor: text.trim() ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
        </button>
      </form>
      </>)}
    </main>
  );
}
