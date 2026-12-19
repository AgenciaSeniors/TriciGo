'use client';

/**
 * Support ticket detail (web) — parity con apps/client/app/profile/ticket-detail.
 * Loads a ticket + its message thread (supportService) and lets the rider reply
 * until the ticket is resolved/closed. Reached from the /support ticket list.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { getSupabaseClient, supportService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { SupportTicket, TicketMessage } from '@tricigo/types';
import { cubaTimeZone } from '@tricigo/utils';
import { redirectToLogin } from '@/lib/loginReturn';

const STATUS_COLORS: Record<string, string> = {
  open: 'var(--info, #3B82F6)',
  in_progress: 'var(--warning, #F59E0B)',
  waiting_user: 'var(--warning, #F59E0B)',
  resolved: 'var(--success, #10B981)',
  closed: 'var(--text-tertiary, #6B7280)',
};

export default function TicketDetailPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const router = useRouter();
  const { t } = useTranslation();

  const STATUS_LABELS: Record<string, string> = {
    open: t('web:support.status_open', { defaultValue: 'Abierto' }),
    in_progress: t('web:support.status_in_progress', { defaultValue: 'En progreso' }),
    waiting_user: t('web:support.status_waiting_you', { defaultValue: 'Esperando tu respuesta' }),
    resolved: t('web:support.status_resolved', { defaultValue: 'Resuelto' }),
    closed: t('web:support.status_closed', { defaultValue: 'Cerrado' }),
  };

  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setAuthLoading(false);
    });
  }, []);

  useEffect(() => {
    if (!authLoading && !userId) redirectToLogin(router);
  }, [authLoading, userId, router]);

  // TG-328: every operation belongs to one scope (account + ticket) and one generation of it. The
  // generation moves on every scope change, also back to a ticket seen before (A -> B -> A), and on
  // unmount, so a late answer of an old send or read never touches what the page shows now.
  const scopeKey = `${userId ?? ''}:${ticketId ?? ''}`;
  const generationRef = useRef(0);
  const scopeKeyRef = useRef(scopeKey);
  const sendingRef = useRef(false);
  if (scopeKeyRef.current !== scopeKey) {
    scopeKeyRef.current = scopeKey;
    generationRef.current += 1;
    sendingRef.current = false;
  }
  const [stateScope, setStateScope] = useState(scopeKey);
  const [sendFailed, setSendFailed] = useState(false);
  if (stateScope !== scopeKey) {
    // The send state is of the scope it started in: a new ticket starts free to send.
    setStateScope(scopeKey);
    setSending(false);
    setSendFailed(false);
    // The read state too: the new scope shows nothing of the old one and loads on its own.
    setTicket(null);
    setMessages([]);
    setLoading(true);
  }
  useEffect(() => () => { generationRef.current += 1; }, []);
  // Only the newest read of the current generation may change the page.
  const readSeq = useRef(0);

  const fetchData = useCallback(async () => {
    if (!ticketId) return;
    const generation = generationRef.current;
    const seq = ++readSeq.current;
    const current = () => generation === generationRef.current && seq === readSeq.current;
    try {
      const [ticketData, messagesData] = await Promise.all([
        supportService.getTicket(ticketId),
        supportService.getMessages(ticketId),
      ]);
      if (!current()) return;
      setTicket(ticketData);
      setMessages(messagesData);
    } catch {
      /* silent — empty state covers it */
    } finally {
      if (current()) setLoading(false);
    }
  }, [ticketId]);

  useEffect(() => {
    if (userId) fetchData();
  }, [userId, fetchData]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // TG-328: the field keeps what the rider typed while the reply is on its way. A failed send says
  // so beside the composer and leaves the field as it is; a success only clears the field if it
  // still holds what was sent. One send at a time, until it settles.
  const draftRef = useRef(messageText);
  draftRef.current = messageText;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const draft = messageText;
    const body = draft.trim();
    if (!userId || !ticketId || !body || sendingRef.current) return;
    const generation = generationRef.current;
    const current = () => generation === generationRef.current;
    sendingRef.current = true;
    setSending(true);
    setSendFailed(false);
    let sent = false;
    try {
      await supportService.sendMessage({ ticket_id: ticketId, sender_id: userId, message: body });
      sent = true;
    } catch {
      if (current()) setSendFailed(true);
    } finally {
      // An old send releases nothing: the lock and the button now belong to the new scope.
      if (current()) {
        sendingRef.current = false;
        setSending(false);
      }
    }
    if (!sent || !current()) return;
    if (draftRef.current === draft) setMessageText('');
    // A failed reload after a saved reply is not a failed send: fetchData handles its own errors.
    await fetchData();
  }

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

  const status = ticket?.status ?? 'open';
  const isClosed = status === 'closed' || status === 'resolved';

  return (
    <main style={{ maxWidth: 600, margin: '0 auto', display: 'flex', flexDirection: 'column', height: 'calc(100vh - 120px)' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '1rem', borderBottom: '1px solid var(--border-light)', background: 'var(--bg-card)' }}>
        <Link href="/support" style={{ color: 'var(--text-primary)', textDecoration: 'none' }} aria-label={t('web:support.back_aria', { defaultValue: 'Volver a soporte' })}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
        </Link>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontSize: '1rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ticket?.subject ?? 'Ticket'}
          </h1>
          <span style={{ fontSize: '0.78rem', fontWeight: 600, color: STATUS_COLORS[status] ?? 'var(--text-tertiary)' }}>
            {STATUS_LABELS[status] ?? status}
          </span>
        </div>
      </div>

      {/* Messages */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {loading ? (
          <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem', textAlign: 'center', padding: '2rem' }}>
            {t('loading', { defaultValue: 'Cargando...' })}
          </p>
        ) : (
          <>
            {/* Original ticket description as the first bubble */}
            {ticket?.description && (
              <div style={{ alignSelf: 'flex-end', maxWidth: '80%' }}>
                <div style={{ padding: '0.75rem 1rem', borderRadius: '1rem 1rem 0.25rem 1rem', background: 'var(--primary)', color: 'var(--on-primary)' }}>
                  <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.4 }}>{ticket.description}</p>
                </div>
              </div>
            )}
            {messages.length === 0 && !ticket?.description ? (
              <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem', textAlign: 'center', padding: '2rem' }}>
                {t('profile.ticket_no_messages', { defaultValue: 'No hay mensajes aún. Escribe el primero.' })}
              </p>
            ) : (
              messages.map((m) => {
                const isOwn = m.sender_id === userId && !m.is_admin;
                return (
                  <div key={m.id} style={{ alignSelf: isOwn ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
                    <div style={{
                      padding: '0.75rem 1rem',
                      borderRadius: isOwn ? '1rem 1rem 0.25rem 1rem' : '1rem 1rem 1rem 0.25rem',
                      background: isOwn ? 'var(--primary)' : m.is_admin ? 'rgba(59,130,246,0.12)' : 'var(--bg-card)',
                      color: isOwn ? 'var(--on-primary)' : 'var(--text-primary)',
                      border: isOwn ? 'none' : '1px solid var(--border-light)',
                    }}>
                      {m.is_admin && (
                        <p style={{ margin: '0 0 0.2rem', fontSize: '0.7rem', fontWeight: 700, color: 'var(--info, #3B82F6)' }}>
                          {t('profile.support_label', { defaultValue: 'Soporte' })}
                        </p>
                      )}
                      <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.4 }}>{m.message}</p>
                    </div>
                    <p style={{ margin: '0.2rem 0.25rem 0', fontSize: '0.7rem', color: 'var(--text-tertiary)', textAlign: isOwn ? 'right' : 'left' }}>
                      {new Date(m.created_at).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(m.created_at) })}
                    </p>
                  </div>
                );
              })
            )}
          </>
        )}
        <div ref={endRef} />
      </div>

      {/* Reply input or closed notice */}
      {isClosed ? (
        <div style={{ padding: '0.75rem 1rem', borderTop: '1px solid var(--border-light)', background: 'var(--bg-page)', textAlign: 'center' }}>
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-tertiary)' }}>
            {/* The key exists in common.json with a {{status}} placeholder —
                without passing the variable the literal "{{status}}" rendered. */}
            {t('profile.ticket_closed_message', { status: (STATUS_LABELS[status] ?? status).toLowerCase() })}
          </p>
        </div>
      ) : (
        <>
        {sendFailed && (
          <p role="alert" aria-live="polite" style={{ padding: '0.5rem 0.75rem', margin: '0.5rem 1rem 0', fontSize: '0.82rem', color: 'var(--text-primary)', borderLeft: '3px solid var(--error)', background: 'var(--bg-card)' }}>
            {t('profile.ticket_send_failed', { defaultValue: 'No se pudo enviar tu mensaje. Revisa la conversación por si ya llegó y toca enviar para intentarlo de nuevo.' })}
          </p>
        )}
        <form onSubmit={handleSend} style={{ display: 'flex', gap: '0.5rem', padding: '0.75rem 1rem', borderTop: '1px solid var(--border-light)', background: 'var(--bg-card)' }}>
          <input
            type="text"
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            placeholder={t('profile.ticket_message_placeholder', { defaultValue: 'Escribe un mensaje...' })}
            aria-label={t('type_message', { defaultValue: 'Escribe un mensaje...' })}
            style={{ flex: 1, padding: '0.75rem 1rem', borderRadius: '1.5rem', border: '1px solid var(--border)', background: 'var(--bg-page)', color: 'var(--text-primary)', fontSize: '0.9rem', outline: 'none' }}
          />
          <button
            type="submit"
            disabled={!messageText.trim() || sending}
            style={{ width: 44, height: 44, borderRadius: '50%', border: 'none', background: messageText.trim() ? 'var(--primary)' : 'var(--border)', color: messageText.trim() ? 'var(--on-primary)' : 'white', cursor: messageText.trim() ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
            aria-label={t('web:support.send_message_aria', { defaultValue: 'Enviar mensaje' })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
          </button>
        </form>
        </>
      )}
    </main>
  );
}
