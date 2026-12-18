'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Headphones, Send } from 'lucide-react';
import { caseOpsService, supportService } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { PersonCell } from '@/components/data/PersonCell';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import type { SupportTicket, TicketMessage, TicketStatus } from '@tricigo/types';
import { isOpsStaleError, opsErrorMessage } from '@/lib/opsErrors';
import { usePanelCan } from '@/lib/usePanelCan';
import { formatAdminDate } from '@/lib/formatDate';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { StatusBadge } from '@/components/data/StatusBadge';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { otherLabel } from '@/lib/labels';

type Filter = TicketStatus | 'all';

const PRIORITY_CLASS: Record<string, string> = {
  low: 'bg-surface-sunken text-ink-muted',
  normal: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  high: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  urgent: 'bg-red-600 text-white',
};

export default function SupportPage() {
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const canReply = can('tickets.act');
  const { showToast } = useToast();

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<Filter>('open');
  const [selected, setSelected] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  // TG-155: each ticket keeps its own draft and its own pending send. Every selection (open,
  // back, reopening the same ticket, a tab change, a ticket link) bumps selectionGenRef, and a
  // read or link lookup applies its answer only if its generation is still the current one.
  //
  // TG-155 cycle 2: every async result asks two questions before it touches state.
  // 1. Is this still the selection it was started for? (selectionGenRef, for the detail)
  // 2. Has anything newer happened to this ticket since it started? Each ticket has a version
  //    (versionsRef), bumped by every confirmed write (reply, status change) and by every read that
  //    sets its status (the tray, a re-read). A result that started at an older version never
  //    overwrites the status a newer change set: it keeps the status already known
  //    (knownStatusRef) and, for a reply, re-reads the ticket from the server instead of guessing.
  //    A reply's own message is never lost: confirmedMessagesRef keeps it and every messages read
  //    is merged with it, de-duplicated by id. The tray itself also keeps only its newest answer
  //    (listGenRef), and a tray reload uses the tab that is active when it runs.
  const versionsRef = useRef<Map<string, number>>(new Map());
  const knownStatusRef = useRef<Map<string, TicketStatus>>(new Map());
  const confirmedMessagesRef = useRef<Map<string, TicketMessage[]>>(new Map());
  const listGenRef = useRef(0);
  const statusFilterRef = useRef<Filter>('open');
  const versionOf = (ticketId: string) => versionsRef.current.get(ticketId) ?? 0;
  const bumpVersion = (ticketId: string) => versionsRef.current.set(ticketId, versionOf(ticketId) + 1);
  const withConfirmed = (ticketId: string, read: TicketMessage[]): TicketMessage[] => {
    const extra = (confirmedMessagesRef.current.get(ticketId) ?? []).filter((m) => !read.some((r) => r.id === m.id));
    return extra.length ? [...read, ...extra] : read;
  };
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingIds, setSendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const sendingRef = useRef<Set<string>>(new Set());
  const selectedIdRef = useRef<string | null>(null);
  const selectionGenRef = useRef(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const reply = selected ? drafts[selected.id] ?? '' : '';
  const sending = !!selected && sendingIds.has(selected.id);
  const setDraft = useCallback((ticketId: string, text: string) => {
    setDrafts((prev) => {
      if (text) return { ...prev, [ticketId]: text };
      const { [ticketId]: _dropped, ...rest } = prev;
      return rest;
    });
  }, []);
  const selectTicket = useCallback((ticket: SupportTicket | null): number => {
    selectionGenRef.current += 1;
    selectedIdRef.current = ticket?.id ?? null;
    setSelected(ticket);
    setMessages([]);
    return selectionGenRef.current;
  }, []);
  const markSending = useCallback((ticketId: string, on: boolean) => {
    if (on) sendingRef.current.add(ticketId);
    else sendingRef.current.delete(ticketId);
    setSendingIds(new Set(sendingRef.current));
  }, []);

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'all', label: t('support.filter_all', { defaultValue: 'Todos' }) },
    { id: 'open', label: t('support.filter_open', { defaultValue: 'Abiertos' }), tone: 'info' },
    { id: 'in_progress', label: t('support.filter_in_progress', { defaultValue: 'En progreso' }), tone: 'warning' },
    { id: 'waiting_user', label: t('support.filter_waiting_user', { defaultValue: 'Esperando usuario' }), tone: 'warning' },
    { id: 'resolved', label: t('support.filter_resolved', { defaultValue: 'Resueltos' }), tone: 'success' },
    { id: 'closed', label: t('support.filter_closed', { defaultValue: 'Cerrados' }) },
  ], [t]);

  const priorityLabel = useCallback((p: string): string => {
    const fallbacks: Record<string, string> = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
    return t(`support.priority_${p}`, { defaultValue: fallbacks[p] ?? otherLabel(t) });
  }, [t]);

  const categoryLabel = useCallback((c: string): string => {
    const fallbacks: Record<string, string> = {
      ride_issue: 'Problema con viaje', payment_issue: 'Pago', driver_complaint: 'Queja conductor',
      passenger_complaint: 'Queja pasajero', account_issue: 'Cuenta', app_bug: 'Bug en la app',
      feature_request: 'Sugerencia', other: 'Otro',
    };
    return t(`support.category_${c}`, { defaultValue: fallbacks[c] ?? otherLabel(t) });
  }, [t]);

  statusFilterRef.current = statusFilter;
  const fetchTickets = useCallback(async () => {
    const gen = ++listGenRef.current;
    const filter = statusFilterRef.current;
    const started = new Map(versionsRef.current);
    setLoading(true);
    setError(null);
    try {
      const data = await supportService.getAllTickets({
        status: filter === 'all' ? undefined : filter,
        limit: 100,
      });
      if (listGenRef.current !== gen) return;
      // A ticket changed since this read started keeps the status that change set.
      const merged = data.map((ticket) => {
        const known = knownStatusRef.current.get(ticket.id);
        if (versionOf(ticket.id) !== (started.get(ticket.id) ?? 0) && known) return { ...ticket, status: known };
        bumpVersion(ticket.id);
        knownStatusRef.current.set(ticket.id, ticket.status);
        return ticket;
      });
      setTickets(merged);
    } catch (err) {
      if (listGenRef.current !== gen) return;
      setTickets([]);
      setError(getErrorMessage(err));
    } finally {
      if (listGenRef.current === gen) setLoading(false);
    }
  }, []);

  // Reload the tray whenever the tab changes; fetchTickets reads the tab from statusFilterRef.
  useEffect(() => {
    void fetchTickets();
  }, [fetchTickets, statusFilter]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const openTicketDetail = useCallback(async (ticket: SupportTicket) => {
    const gen = selectTicket(ticket);
    try {
      const msgs = await supportService.getMessages(ticket.id);
      if (selectionGenRef.current !== gen) return;
      setMessages(withConfirmed(ticket.id, msgs));
    } catch (err) {
      if (selectionGenRef.current === gen) showToast('error', getErrorMessage(err));
    }
  }, [selectTicket, showToast]);

  // The new-ticket push opens /support?ticket=<id> (00732): show that ticket, whatever the filter.
  // Read from window.location, as /drivers?status=, to avoid useSearchParams' Suspense requirement.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('ticket');
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return;
    let cancelled = false;
    // A ticket picked by hand (or a tab change) while the link is looked up wins over the link.
    const gen = selectionGenRef.current;
    const stale = () => cancelled || selectionGenRef.current !== gen;
    void (async () => {
      try {
        const ticket = await supportService.getTicket(id, { includeRequester: true });
        if (stale()) return;
        if (ticket) void openTicketDetail(ticket);
        else showToast('error', t('support.ticket_not_found', { defaultValue: 'Ese ticket ya no existe.' }));
      } catch (err) {
        if (!stale()) showToast('error', getErrorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openTicketDetail, showToast, t]);

  const applyStatus = useCallback((ticketId: string, status: TicketStatus) => {
    knownStatusRef.current.set(ticketId, status);
    setTickets((prev) => prev.map((x) => (x.id === ticketId ? { ...x, status } : x)));
    setSelected((prev) => (prev?.id === ticketId ? { ...prev, status } : prev));
  }, []);

  const rereadStatus = useCallback(async (ticketId: string) => {
    const startedAt = versionOf(ticketId);
    try {
      const fresh = await supportService.getTicket(ticketId);
      if (!fresh || versionOf(ticketId) !== startedAt) return;
      bumpVersion(ticketId);
      applyStatus(ticketId, fresh.status);
    } catch {
      // The status already on screen stays; the next tray read corrects it.
    }
  }, [applyStatus]);

  const handleReply = async () => {
    // One send per ticket at a time; another ticket can be answered meanwhile.
    if (!selected || !reply.trim() || sendingRef.current.has(selected.id)) return;
    const ticketId = selected.id;
    const subject = selected.subject;
    const text = reply;
    const startedAt = versionOf(ticketId);
    markSending(ticketId, true);
    // A confirmation or error for a ticket that is no longer on screen names it.
    const elsewhere = () => selectedIdRef.current !== ticketId;
    try {
      // The server answers as support and moves an open ticket to in_progress in the same call.
      const { message: msg, status } = await caseOpsService.replyTicket(ticketId, text);
      // The sent text leaves its own ticket's draft, unless the draft changed meanwhile.
      setDrafts((prev) => {
        if (prev[ticketId] !== text) return prev;
        const { [ticketId]: _sent, ...rest } = prev;
        return rest;
      });
      const confirmed = confirmedMessagesRef.current.get(ticketId) ?? [];
      if (!confirmed.some((m) => m.id === msg.id)) confirmedMessagesRef.current.set(ticketId, [...confirmed, msg]);
      if (!elsewhere()) setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (versionOf(ticketId) === startedAt) {
        bumpVersion(ticketId);
        applyStatus(ticketId, status);
      } else {
        // Something newer happened to this ticket while the reply was on its way: its status may
        // be older than what is on screen. Keep what is shown and ask the server.
        bumpVersion(ticketId);
        void rereadStatus(ticketId);
      }
      showToast('success', elsewhere()
        ? t('support.toast_sent_to', { subject, defaultValue: 'Respuesta enviada a «{{subject}}»' })
        : t('support.toast_sent', { defaultValue: 'Respuesta enviada' }));
    } catch (err) {
      const reason = opsErrorMessage(err, t);
      showToast('error', elsewhere()
        ? t('support.toast_send_failed_to', { subject, reason, defaultValue: 'No se envió la respuesta a «{{subject}}»: {{reason}}' })
        : reason);
    } finally {
      markSending(ticketId, false);
    }
  };

  const handleStatusChange = async (ticketId: string, newStatus: TicketStatus) => {
    const shown = tickets.find((x) => x.id === ticketId)?.status ?? selected?.status;
    if (!shown) return;
    const filterAtStart = statusFilterRef.current;
    try {
      await caseOpsService.updateTicket(ticketId, newStatus, shown);
      // The server applied it only if the ticket still had the status shown, so newStatus is the
      // ticket's status at that commit; a reply can't move a ticket out of it afterwards.
      bumpVersion(ticketId);
      applyStatus(ticketId, newStatus);
      showToast('success', t('support.toast_status_updated', { defaultValue: 'Estado actualizado' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      if (isOpsStaleError(err)) {
        if (selectedIdRef.current === ticketId) selectTicket(null);
        // A tab change since the click already loaded the new tab; reload only the tab still shown.
        if (statusFilterRef.current === filterAtStart) void fetchTickets();
      }
    }
  };

  const renderList = () => {
    if (loading) {
      return (
        <div className="space-y-3 p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-surface-sunken p-3">
              <div className="h-9 w-9 animate-pulse rounded-xl bg-line-strong" />
              <div className="flex-1 space-y-1.5">
                <div className="h-3 w-3/4 animate-pulse rounded bg-line-strong" />
                <div className="h-2.5 w-1/3 animate-pulse rounded bg-line-strong" />
              </div>
            </div>
          ))}
        </div>
      );
    }
    if (error) {
      return (
        <div className="p-6">
          <DataEmptyState
            icon={Headphones}
            tone="danger"
            title={t('support.load_error_title', { defaultValue: 'No pudimos cargar los tickets' })}
            body={error}
            action={{ label: t('support.retry', { defaultValue: 'Reintentar' }), onClick: () => void fetchTickets() }}
          />
        </div>
      );
    }
    if (tickets.length === 0) {
      return (
        <div className="p-6">
          <DataEmptyState
            icon={Headphones}
            title={t('support.empty_title', { defaultValue: 'Sin tickets' })}
            body={t(`support.empty_${statusFilter}`)}
          />
        </div>
      );
    }
    return (
      <ul className="divide-y divide-line">
        {tickets.map((ticket) => {
          const active = selected?.id === ticket.id;
          const priorityClass = PRIORITY_CLASS[ticket.priority] ?? PRIORITY_CLASS.normal!;
          return (
            <li key={ticket.id} className={active ? 'bg-primary-500/[0.08]' : undefined}>
              <button
                type="button"
                onClick={() => void openTicketDetail(ticket)}
                aria-current={active ? 'true' : undefined}
                className="flex w-full items-start gap-3 px-4 pb-2 pt-3 text-left transition-colors hover:bg-surface-sunken"
              >
                <span
                  className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${
                    active ? 'bg-primary-500/15 text-primary-500' : 'bg-surface-sunken text-ink-muted'
                  }`}
                >
                  <Headphones className="h-4 w-4" strokeWidth={1.9} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-start justify-between gap-2">
                    <span className="truncate text-[13px] font-medium text-ink">
                      {ticket.subject}
                    </span>
                    <StatusBadge domain="support" status={ticket.status} />
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-subtle">
                    <span className="truncate">
                      {categoryLabel(ticket.category)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium ${priorityClass}`}
                    >
                      {priorityLabel(ticket.priority)}
                    </span>
                    <span className="ml-auto">{formatAdminDate(ticket.created_at)}</span>
                  </span>
                </span>
              </button>
              <div className="px-4 pb-3 pl-16">
                <PersonCell id={ticket.user_id} person={ticket.requester} />
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('support.page_eyebrow', { defaultValue: 'Operación · soporte' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('support.title', { defaultValue: 'Soporte' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('support.page_description', { defaultValue: 'Conversaciones con pasajeros y conductores. Responde rápido, resuelve mejor.' })}
          </p>
        </div>
      </div>

      <FilterBar<Filter>
        tabs={TABS}
        activeTab={statusFilter}
        onTabChange={(id) => {
          setStatusFilter(id);
          selectTicket(null);
        }}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        {/* TG-155: on a phone the tray and the open ticket take turns; from lg up they sit side by side. */}
        <div data-testid="support-tray" className={`admin-card overflow-hidden lg:col-span-2 ${selected ? 'hidden lg:block' : ''}`}>
          <div className="border-b border-line px-4 py-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
              {t('support.tray_eyebrow', { defaultValue: 'Bandeja' })}
            </p>
            <h2 className="font-display text-[15px] font-semibold text-ink">
              {t('support.tray_title', { defaultValue: 'Tickets' })} ({tickets.length})
            </h2>
          </div>
          <div className="overflow-y-auto lg:max-h-[660px]">{renderList()}</div>
        </div>

        <div data-testid="support-detail" className={`admin-card lg:col-span-3 ${selected ? '' : 'hidden lg:block'}`}>
          {!selected ? (
            <div className="flex min-h-[480px] items-center justify-center p-6">
              <DataEmptyState
                icon={Headphones}
                title={t('support.pick_title', { defaultValue: 'Elige un ticket' })}
                body={t('support.pick_body', { defaultValue: 'Selecciona uno en la bandeja para ver la conversación y responder.' })}
              />
            </div>
          ) : (
            <div className="flex h-[calc(100dvh-11rem)] min-h-[420px] flex-col lg:h-[660px]">
              <button
                type="button"
                onClick={() => selectTicket(null)}
                className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-left text-[12.5px] font-medium text-primary-700 dark:text-primary-400 lg:hidden"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                {t('panel_phone.back_to_tray', { defaultValue: 'Volver a la bandeja' })}
              </button>
              <div className="flex flex-wrap items-start gap-3 border-b border-line px-4 py-4 sm:px-5">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                    {categoryLabel(selected.category)}
                  </p>
                  <h2 className="font-display text-[17px] font-semibold text-ink">
                    {selected.subject}
                  </h2>
                  <PersonCell id={selected.user_id} person={selected.requester} />
                  {selected.description && (
                    <p className="mt-1 text-[12.5px] text-ink-muted">{selected.description}</p>
                  )}
                  {selected.ride_id && (
                    <Link
                      href={`/rides/${selected.ride_id}`}
                      className="mt-1 inline-block text-[12.5px] font-medium text-primary-700 hover:underline dark:text-primary-400"
                    >
                      {t('support.ticket_ride', { defaultValue: 'Ver el viaje' })} #{selected.ride_id.slice(0, 8)}
                    </Link>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <StatusBadge domain="support" status={selected.status} size="md" />
                  {canReply && (
                    <div className="flex gap-1.5">
                      {selected.status !== 'resolved' && (
                        <button
                          onClick={() => void handleStatusChange(selected.id, 'resolved')}
                          className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400"
                        >
                          {t('support.btn_resolve', { defaultValue: 'Resolver' })}
                        </button>
                      )}
                      {selected.status !== 'closed' && (
                        <button
                          onClick={() => void handleStatusChange(selected.id, 'closed')}
                          className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink"
                        >
                          {t('support.btn_close', { defaultValue: 'Cerrar' })}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                <div className="flex flex-col gap-3">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1 ${
                        msg.is_admin ? 'items-end' : 'items-start'
                      }`}
                    >
                      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-subtle">
                        {msg.is_admin
                          ? t('support.sender_support', { defaultValue: 'Soporte' })
                          : t('support.sender_user', { defaultValue: 'Usuario' })} · {formatAdminDate(msg.created_at)}
                      </p>
                      <div
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-[13px] ${
                          msg.is_admin
                            ? 'bg-primary-500/10 text-ink'
                            : 'border border-line bg-surface-sunken text-ink'
                        }`}
                      >
                        {msg.message}
                      </div>
                    </div>
                  ))}
                  {messages.length === 0 && (
                    <p className="py-6 text-center text-[12.5px] italic text-ink-subtle">
                      {t('support.no_messages', { defaultValue: 'Sin mensajes todavía.' })}
                    </p>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              </div>

              {canReply && (
                <div className="flex items-center gap-2 border-t border-line px-4 py-3">
                  <input
                    value={reply}
                    onChange={(e) => setDraft(selected.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && reply.trim()) {
                        e.preventDefault();
                        void handleReply();
                      }
                    }}
                    placeholder={t('support.reply_placeholder', { defaultValue: 'Escribe tu respuesta y aprieta Enter…' })}
                    aria-label={t('support.reply_aria', { defaultValue: 'Respuesta' })}
                    className="h-10 flex-1 rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-none"
                  />
                  <button
                    onClick={() => void handleReply()}
                    disabled={sending || !reply.trim()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-[12px] font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending
                      ? t('support.sending', { defaultValue: 'Enviando…' })
                      : t('support.send', { defaultValue: 'Enviar' })}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
