'use client';

// The account's support tickets on /support: the list and the "new ticket"
// form, which a link can open with a category and a ride (TG-18, point 8). It
// needs the session, so it is a client component; the help around it (H1, the
// contact with the support WhatsApp, the questions) is SupportHelp, which is in
// the HTML without a session (TG-48).

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { getSupabaseClient, supportService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { SupportTicket, TicketCategory } from '@tricigo/types';
import { cubaTimeZone } from '@tricigo/utils';
import { readSupportReportRequest, SUPPORT_FORM_CATEGORIES, type SupportReportRequest } from '@/lib/supportReport';

const STATUS_COLORS: Record<string, string> = {
  open: 'var(--info, #3B82F6)',
  in_progress: 'var(--warning, #F59E0B)',
  waiting_user: 'var(--warning, #F59E0B)',
  resolved: 'var(--success, #10B981)',
  closed: 'var(--text-tertiary, #6B7280)',
};

const CATEGORY_VALUES = SUPPORT_FORM_CATEGORIES;

export default function SupportTickets() {
  const { t } = useTranslation('web');
  const [userId, setUserId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<TicketCategory>('ride_issue');
  const [submitting, setSubmitting] = useState(false);
  // What the URL asked for (/support?category=…&ride=…, TG-18 point 8), read once in the browser.
  const [request, setRequest] = useState<SupportReportRequest | null>(null);
  // The ride the ticket goes with: only once the server showed it is the rider's.
  const [rideId, setRideId] = useState<string | null>(null);

  const STATUS_LABELS: Record<string, string> = {
    open: t('support.status_open', { defaultValue: 'Abierto' }),
    in_progress: t('support.status_in_progress', { defaultValue: 'En progreso' }),
    waiting_user: t('support.status_waiting_user', { defaultValue: 'Esperando respuesta' }),
    resolved: t('support.status_resolved', { defaultValue: 'Resuelto' }),
    closed: t('support.status_closed', { defaultValue: 'Cerrado' }),
  };

  const CATEGORY_LABELS: Record<TicketCategory, string> = {
    ride_issue: t('support.category_ride_issue', { defaultValue: 'Problema con viaje' }),
    payment_issue: t('support.category_payment_issue', { defaultValue: 'Pago / Facturación' }),
    driver_complaint: t('support.category_driver_complaint', { defaultValue: 'Queja sobre conductor' }),
    passenger_complaint: t('support.category_other', { defaultValue: 'Otro' }),
    account_issue: t('support.category_account_issue', { defaultValue: 'Mi cuenta' }),
    app_bug: t('support.category_app_bug', { defaultValue: 'Error en la app' }),
    feature_request: t('support.category_other', { defaultValue: 'Otro' }),
    other: t('support.category_other', { defaultValue: 'Otro' }),
  };

  // The zone depends on the date (cubaTimeZone), so one formatter per date.
  const dateFormatter = {
    format: (d: Date) =>
      new Intl.DateTimeFormat('es', {
        timeZone: cubaTimeZone(d),
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(d),
  };

  useEffect(() => {
    let cancelled = false;
    getSupabaseClient()
      .auth.getSession()
      .then(({ data: { session } }) => {
        if (!cancelled) setUserId(session?.user?.id ?? null);
      })
      // Without a readable session the page still offers the help and the sign-in link.
      .catch(() => {
        if (!cancelled) setUserId(null);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    fetchTickets();
  }, [userId]);

  useEffect(() => {
    setRequest(readSupportReportRequest(window.location.search));
  }, []);

  // A link that asks for the form (the safety centre's "Reportar un problema")
  // opens it with the category, and with the ride when the rider can read it as
  // theirs. The server checks it again when the ticket is created (00653).
  useEffect(() => {
    if (!userId || !request) return;
    setCategory(request.category);
    setShowForm(true);
    if (!request.rideId) return;
    let cancelled = false;
    getSupabaseClient()
      .from('rides')
      .select('id')
      .eq('id', request.rideId)
      .eq('customer_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data?.id === request.rideId) setRideId(request.rideId);
      }, () => { /* without the ride, the ticket still goes */ });
    return () => {
      cancelled = true;
    };
  }, [userId, request]);

  async function fetchTickets() {
    if (!userId) return;
    try {
      const data = await supportService.getUserTickets(userId);
      setTickets(data ?? []);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!userId || !subject.trim() || !description.trim()) return;
    setSubmitting(true);
    try {
      await supportService.createTicket({
        user_id: userId,
        ...(rideId ? { ride_id: rideId } : {}),
        category,
        subject: subject.trim(),
        description: description.trim(),
      });
      setSubject('');
      setDescription('');
      setRideId(null);
      setShowForm(false);
      fetchTickets();
    } catch {
      // silent
    } finally {
      setSubmitting(false);
    }
  }

  const title = (
    <h2 id="support-tickets-title" style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
      {t('support.tickets_title', { defaultValue: 'Tus tickets' })}
    </h2>
  );

  // The server's HTML and the first render in the browser: the session is not
  // known yet. A placeholder the size of the sign-in card, with no text, so the
  // help below does not jump and nothing says "Cargando" to a crawler.
  if (authLoading) {
    return (
      <section aria-labelledby="support-tickets-title" aria-busy="true" style={{ marginBottom: '2.5rem' }}>
        <div style={{ marginBottom: '1rem' }}>{title}</div>
        <div style={{ height: 112, background: 'var(--bg-card)', border: '1px solid var(--border-light)', borderRadius: '1rem' }} />
      </section>
    );
  }

  if (!userId) {
    return (
      <section aria-labelledby="support-tickets-title" style={{ marginBottom: '2.5rem' }}>
        <div style={{ marginBottom: '1rem' }}>{title}</div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '0.85rem',
            padding: '1.25rem',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-light)',
            borderRadius: '1rem',
          }}
        >
          <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            {t('support.login_prompt', { defaultValue: 'Inicia sesión para ver tus tickets' })}
          </p>
          <Link
            href={request ? `/login?return=${encodeURIComponent(`/support${window.location.search}`)}` : '/login?return=/support'}
            style={{
              display: 'inline-block',
              padding: '0.6rem 1.1rem',
              borderRadius: '0.75rem',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              fontWeight: 600,
              fontSize: '0.9rem',
              textDecoration: 'none',
            }}
          >
            {t('support.login_link', { defaultValue: 'Iniciar sesión' })}
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="support-tickets-title" style={{ marginBottom: '2.5rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '1rem' }}>
        {title}
        <button
          onClick={() => setShowForm(!showForm)}
          style={{
            padding: '0.5rem 1rem',
            borderRadius: '0.75rem',
            border: 'none',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            fontWeight: 600,
            fontSize: '0.875rem',
            cursor: 'pointer',
          }}
        >
          {showForm ? t('support.cancel', { defaultValue: 'Cancelar' }) : t('support.new_ticket', { defaultValue: '+ Nuevo ticket' })}
        </button>
      </div>

      {/* New Ticket Form */}
      {showForm && (
        <form onSubmit={handleSubmit} style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          padding: '1.5rem',
          marginBottom: '2rem',
        }}>
          {rideId && (
            <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
              {t('support.ride_attached')}
            </p>
          )}
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem', color: 'var(--text-secondary)' }}>
              {t('support.category_label', { defaultValue: 'Categoría' })}
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '0.5rem',
                border: '1px solid var(--border)',
                background: 'var(--bg-page)',
                color: 'var(--text-primary)',
                fontSize: '0.95rem',
              }}
            >
              {CATEGORY_VALUES.map((value) => (
                <option key={value} value={value}>{CATEGORY_LABELS[value]}</option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem', color: 'var(--text-secondary)' }}>
              {t('support.subject_label', { defaultValue: 'Asunto' })}
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={t('support.subject_placeholder', { defaultValue: 'Describe brevemente tu problema' })}
              required
              // Matches the mobile help screens (100) and stays under the
              // createTicketSchema ceiling (500), which createTicket now
              // enforces — the input must never be able to build a payload
              // the service will reject.
              maxLength={100}
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '0.5rem',
                border: '1px solid var(--border)',
                background: 'var(--bg-page)',
                color: 'var(--text-primary)',
                fontSize: '0.95rem',
              }}
            />
          </div>

          <div style={{ marginBottom: '1.25rem' }}>
            <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem', color: 'var(--text-secondary)' }}>
              {t('support.description_label', { defaultValue: 'Descripción' })}
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('support.description_placeholder', { defaultValue: 'Detalla tu problema con toda la información posible' })}
              required
              // createTicketSchema caps description at 5000; without this a
              // pasted wall of text would be rejected by validate() instead of
              // simply not fitting.
              maxLength={5000}
              rows={4}
              style={{
                width: '100%',
                padding: '0.75rem',
                borderRadius: '0.5rem',
                border: '1px solid var(--border)',
                background: 'var(--bg-page)',
                color: 'var(--text-primary)',
                fontSize: '0.95rem',
                resize: 'vertical',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !subject.trim() || !description.trim()}
            style={{
              width: '100%',
              padding: '0.875rem',
              borderRadius: '0.75rem',
              border: 'none',
              background: subject.trim() && description.trim() ? 'var(--primary)' : 'var(--border)',
              color: subject.trim() && description.trim() ? 'var(--on-primary)' : 'var(--text-tertiary)',
              fontWeight: 600,
              fontSize: '0.95rem',
              cursor: subject.trim() && description.trim() ? 'pointer' : 'not-allowed',
            }}
          >
            {submitting ? t('support.submitting', { defaultValue: 'Enviando...' }) : t('support.submit', { defaultValue: 'Enviar ticket' })}
          </button>
        </form>
      )}

      {/* Ticket List */}
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {[1, 2, 3].map((i) => (
            <div key={i} style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '1.25rem' }}>
              <div style={{ width: '60%', height: 16, background: 'var(--border)', borderRadius: 4, marginBottom: '0.5rem', animation: 'pulse 1.5s ease-in-out infinite' }} />
              <div style={{ width: '40%', height: 12, background: 'var(--border)', borderRadius: 4, animation: 'pulse 1.5s ease-in-out 0.2s infinite' }} />
            </div>
          ))}
        </div>
      ) : tickets.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem 1rem' }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="1.5" style={{ margin: '0 auto 1rem' }}>
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <p style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>{t('support.empty_title', { defaultValue: 'No tienes tickets de soporte' })}</p>
          <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem' }}>{t('support.empty_desc', { defaultValue: 'Crea uno si necesitas ayuda' })}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {tickets.map((ticket) => (
            <Link
              key={ticket.id}
              href={`/support/${ticket.id}`}
              style={{
                display: 'block',
                background: 'var(--bg-card)',
                borderRadius: '1rem',
                border: '1px solid var(--border-light)',
                padding: '1.25rem',
                textDecoration: 'none',
                color: 'inherit',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    padding: '0.2rem 0.6rem',
                    borderRadius: '1rem',
                    background: `${STATUS_COLORS[ticket.status]}20`,
                    color: STATUS_COLORS[ticket.status],
                  }}
                >
                  {STATUS_LABELS[ticket.status] ?? ticket.status}
                </span>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>
                  {dateFormatter.format(new Date(ticket.created_at))}
                </span>
              </div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                {ticket.subject}
              </p>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', color: 'var(--text-tertiary)' }}>
                {CATEGORY_LABELS[ticket.category] ?? CATEGORY_LABELS.other}
              </p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
