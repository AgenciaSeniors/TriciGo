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
import { Wordmark } from '@/components/ui/Wordmark';
import { redirectToLogin } from '@/lib/loginReturn';
import { messageMetaOpacity } from './messageMeta';
import './chat.css';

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
  // Who writes is not who gets in the car: "Voy en camino" would be about the wrong person (TG-10).
  // Not known until the ride is read.
  const [forSomeoneElse, setForSomeoneElse] = useState<boolean | null>(null);
  // Block/report the driver (TG-18, as the app's chat menu): the driver's
  // users.id, and the ride's rider, who is the only one who may use it.
  const [driverUserId, setDriverUserId] = useState<string | null>(null);
  const [rideCustomerId, setRideCustomerId] = useState<string | null>(null);
  // A ride can change driver with the chat open. Seeing another one (profile id) is not knowing who that is:
  // the read that says so can fail, and it is asked again until it answers.
  const driverSeenRef = useRef<string | null | undefined>(undefined);
  const driverKnownRef = useRef(false);
  const readingDriverRef = useRef(false);
  // The short reads of the status that answered. Who the driver is takes longer, and says the status it began with.
  const statusReadsRef = useRef(0);
  // That read failed for now, not for good: it is asked again also once the ride closes.
  const [driverUnread, setDriverUnread] = useState(false);
  const [driverReads, setDriverReads] = useState(0);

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
  // And nobody is spoken for until the page knows who travels.
  const quickReplies = getQuickRepliesForRole('rider', rideStatus)
    .filter(({ key }) => forSomeoneElse !== null || (key !== 'on_my_way' && key !== 'wait_please'));

  // The server refuses a message outside these statuses (chat_closed, 00653):
  // no field to write in then. An unknown status keeps it, as before.
  const chatClosed = rideStatus != null && !isRideChatOpen(rideStatus);

  const messagesRef = useRef<HTMLDivElement>(null);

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
    readingDriverRef.current = true;
    const statusReads = statusReadsRef.current;
    (async () => {
      try {
        const ride = await rideService.getRideWithDriver(rideId);
        if (cancelled || !ride) return;
        const failed = !!ride.detail_unresolved?.length;
        const same = ride.driver_id === driverSeenRef.current;
        if (!same) {
          setDriverName(null);
          setDriverSubtitle(null);
        }
        driverSeenRef.current = ride.driver_id;
        driverKnownRef.current = !ride.driver_id || (!!ride.driver_user_id && !failed);
        setDriverUnread(failed);
        // Not over a newer one: it opened again the field of a chat that is closed.
        if (statusReads === statusReadsRef.current) setRideStatus(ride.status);
        setForSomeoneElse(ride.requester_rides_along === false);
        setDriverUserId((known) => ride.driver_user_id ?? (same ? known : null));
        setRideCustomerId(ride.customer_id);
        if (ride.driver_name) setDriverName(ride.driver_name.split(' ')[0] || ride.driver_name);
        const veh = [
          ride.vehicle_make,
          ride.vehicle_model,
          ride.vehicle_plate ? `· ${ride.vehicle_plate}` : null,
        ].filter(Boolean).join(' ');
        if (veh) setDriverSubtitle(veh);
      } catch {
        if (!cancelled) setDriverUnread(true);
      } finally {
        if (!cancelled) readingDriverRef.current = false;
      }
    })();
    return () => { cancelled = true; };
  }, [rideId, driverReads]);

  // The ride moves on while the chat is open (the driver picks the rider up):
  // read its status again every 20 s until it closes. While the status is
  // still unknown (the first read failed) it keeps trying. Only these two
  // columns: the full getRideWithDriver also fetches the driver's phone, and it
  // is read again only for another driver, or until it says who the driver is.
  // "Bloquear conductor" was left pointing at the first one, or missing.
  useEffect(() => {
    if (!rideId || !(rideStatus === 'searching' || shouldRefreshRideChatStatus(rideStatus) || driverUnread)) return;
    let cancelled = false;
    const timer = setInterval(() => {
      getSupabaseClient()
        .from('rides')
        .select('status, driver_id')
        .eq('id', rideId)
        .maybeSingle()
        .then(({ data }) => {
          if (cancelled || !data?.status) return;
          statusReadsRef.current += 1;
          setRideStatus(data.status as string);
          if (data.driver_id !== driverSeenRef.current) {
            driverSeenRef.current = data.driver_id;
            setDriverUserId(null);
            setDriverName(null);
            setDriverSubtitle(null);
          } else if (driverKnownRef.current || readingDriverRef.current) {
            // A new read drops the one on its way: on a slow line none would ever answer.
            return;
          }
          driverKnownRef.current = false;
          setDriverReads((n) => n + 1);
        }, () => { /* keep the last known status */ });
    }, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [rideId, rideStatus, driverUnread]);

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

  // The last message in view, on new messages OR typing toggle. Only the list
  // scrolls: scrollIntoView() also moved the page, and the chat opened with the
  // driver's name behind the site's header.
  useEffect(() => {
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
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
    on_my_way: forSomeoneElse ? 'Ya va en camino' : 'Voy en camino',
    wait_please: forSomeoneElse ? 'Espera un momento, por favor' : 'Espérame por favor',
    thank_you: '¡Gracias!',
  };
  const QUICK_REPLY_LABELS: Record<string, string> = {
    five_more_min: t('web:chat.quick_five_more_min', { defaultValue: '5 minutos más' }),
    on_my_way: forSomeoneElse ? t('web:chat.quick_guest_on_the_way') : t('web:chat.quick_on_my_way', { defaultValue: 'Voy en camino' }),
    wait_please: forSomeoneElse ? t('web:chat.quick_guest_wait') : t('web:chat.quick_wait_please', { defaultValue: 'Espérame por favor' }),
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
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
          <div style={{ marginBottom: '0.5rem' }}><Wordmark /></div>
          <p style={{ fontSize: '0.875rem' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
        </div>
      </div>
    );
  }

  return (
    <main className="chat-page">
      <div className="chat-head">
        <Link className="chat-back" href={!rideStatus ? '/rides' : chatClosed && rideStatus !== 'searching' ? `/rides/${rideId}` : `/track/${rideId}`} aria-label={t('back', { defaultValue: 'Volver' })}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <div className="chat-who">
          <h1>{driverName ?? t('web:track.driver', { defaultValue: 'Conductor' })}</h1>
          <p>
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
          <DriverSafetyActions key={driverUserId} rideId={rideId} reporterId={userId} driverUserId={driverUserId} origin="chat" />
        )}
      </div>

      {/* Messages. tabIndex: a long talk scrolls with the keyboard too. */}
      <div ref={messagesRef} className="chat-messages" tabIndex={0} role="log" aria-label={t('web.chat_ride', { defaultValue: 'Chat del viaje' })}>
        {loading ? (
          <div className="chat-note chat-loading" role="status">
            <svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}>
              <path d="M21 12a9 9 0 1 1-6.219-8.56" strokeLinecap="round" />
            </svg>
            <span>{t('web.loading_messages', { defaultValue: 'Cargando mensajes...' })}</span>
          </div>
        ) : messages.length === 0 ? (
          <p className="chat-note">
            {chatClosed
              ? (rideStatus === 'searching' ? null : t('rider:chat.no_messages_closed'))
              : t('web.no_messages', { defaultValue: 'No hay mensajes aún. Envía el primero.' })}
          </p>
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
                  className="chat-bubble"
                  style={{
                    maxWidth: 'min(85%, 26rem)',
                    borderRadius: isMine ? '1rem 1rem 0.25rem 1rem' : '1rem 1rem 1rem 0.25rem',
                    background: isMine ? (isPending ? 'var(--chat-pending-bg)' : 'var(--primary)') : 'var(--bg-card)',
                    color: isMine ? 'var(--on-primary)' : 'var(--text-primary)',
                    border: isMine ? 'none' : '1px solid var(--border-light)',
                  }}
                >
                  <p style={{ margin: 0, fontSize: '1rem', lineHeight: 1.4 }}>{msg.body}</p>
                  <p style={{
                    margin: '0.25rem 0 0',
                    fontSize: '0.75rem',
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
              className="chat-bubble chat-typing"
              aria-live="polite"
            >
              {t('web.typing', { defaultValue: 'escribiendo…' })}
            </div>
          </div>
        )}
      </div>

      {chatClosed ? (
        <p role="status" className="chat-status">
          {rideStatus === 'searching' ? t('rider:chat.not_open_yet') : t('rider:chat.closed')}
        </p>
      ) : (<>
      {/* Offline: says what happens with what one writes now. */}
      {!isOnline && (
        <p role="status" className="chat-status chat-status--offline">
          {t('web.chat_offline', { defaultValue: 'Sin conexión. Tus mensajes saldrán cuando vuelva la red.' })}
        </p>
      )}

      <div className="chat-compose">
        {/* Quick replies, while the field is empty */}
        {!text.trim() && quickReplies.length > 0 && (
          <div className="chat-quick">
            {quickReplies.map((qr) => (
              <button key={qr.key} type="button" disabled={sending} onClick={() => sendQuick(qr.key)}>
                {QUICK_REPLY_LABELS[qr.key] ?? qr.key}
              </button>
            ))}
          </div>
        )}

        {/* Char counter, near the limit */}
        {text.length >= CHAR_WARN && (
          <p className={`chat-count${text.length >= MAX_CHARS ? ' chat-count--full' : ''}`}>{text.length}/{MAX_CHARS}</p>
        )}

        {sendError && <p role="alert" className="chat-error">{sendError}</p>}

        <form className="chat-form" onSubmit={handleSend}>
          <input
            className="input-base"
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
          />
          <button type="submit" className="chat-send" disabled={!text.trim() || sending} aria-label={t('send', { defaultValue: 'Enviar' })}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </form>
      </div>
      </>)}
    </main>
  );
}
