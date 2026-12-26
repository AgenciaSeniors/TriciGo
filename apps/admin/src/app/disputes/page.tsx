'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Scale } from 'lucide-react';
import { caseOpsService, disputeService, panelReadService, type DisputeEscalation, type PanelDispute, type RefundResolution } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { DisputeStatus, DisputeResolution } from '@tricigo/types';
import { useAdminUser } from '@/lib/useAdminUser';
import { usePanelCan } from '@/lib/usePanelCan';
import { isOpsStaleError, opsErrorMessage } from '@/lib/opsErrors';
import { formatTRC, getErrorMessage } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';
import { useUrlFilter } from '@/hooks/useUrlFilter';
import { useToast } from '@/components/ui/AdminToast';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { StatusBadge } from '@/components/data/StatusBadge';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { otherLabel } from '@/lib/labels';

type Filter = DisputeStatus | 'all';

const PRIORITY_CLASS: Record<string, string> = {
  low: 'bg-surface-sunken text-ink-muted',
  normal: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  high: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  urgent: 'bg-red-600 text-white',
};

const RESOLUTION_OPTIONS: DisputeResolution[] = [
  'full_refund',
  'partial_refund',
  'credit',
  'no_action',
  'warning_issued',
];

function slaStatus(deadline: string | null): 'ok' | 'warning' | 'expired' {
  if (!deadline) return 'ok';
  const remaining = new Date(deadline).getTime() - Date.now();
  if (remaining < 0) return 'expired';
  if (remaining < 6 * 60 * 60 * 1000) return 'warning';
  return 'ok';
}

export default function DisputesPage() {
  const { userId: adminUserId } = useAdminUser();
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can, ready } = usePanelCan();
  // The operator reads the full disputes (00668) and works them; a refund it proposes to an admin,
  // who pays it (00673).
  const fullData = can('detail.full');
  const canAct = can('cases.act');
  const canRefund = can('money.act');

  const [disputes, setDisputes] = useState<PanelDispute[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<Filter>('open');
  const [selected, setSelected] = useState<PanelDispute | null>(null);
  useUrlFilter<Filter>('status', ['open'], setStatusFilter);

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'all', label: t('disputes.filter_all', { defaultValue: 'Todas' }) },
    { id: 'open', label: t('disputes.filter_open', { defaultValue: 'Abiertas' }), tone: 'info' },
    { id: 'under_review', label: t('disputes.filter_under_review', { defaultValue: 'En revisión' }), tone: 'warning' },
    { id: 'escalated', label: t('disputes.filter_escalated', { defaultValue: 'Escaladas' }), tone: 'warning' },
    { id: 'resolved_rider', label: t('disputes.filter_resolved_rider', { defaultValue: 'Resueltas (pasajero)' }), tone: 'success' },
    { id: 'resolved_driver', label: t('disputes.filter_resolved_driver', { defaultValue: 'Resueltas (conductor)' }), tone: 'success' },
    { id: 'closed', label: t('disputes.filter_closed', { defaultValue: 'Cerradas' }), tone: 'default' },
  ], [t]);

  const priorityLabel = useCallback((p: string): string => {
    switch (p) {
      case 'low': return t('disputes.priority_low', { defaultValue: 'Baja' });
      case 'normal': return t('disputes.priority_normal', { defaultValue: 'Normal' });
      case 'high': return t('disputes.priority_high', { defaultValue: 'Alta' });
      case 'urgent': return t('disputes.priority_urgent', { defaultValue: 'Urgente' });
      default: return p;
    }
  }, [t]);

  const reasonLabel = useCallback((r: string): string => {
    const key = `disputes.reason_${r}`;
    const fallbacks: Record<string, string> = {
      wrong_fare: 'Tarifa incorrecta',
      wrong_route: 'Ruta incorrecta',
      driver_behavior: 'Comportamiento del conductor',
      vehicle_condition: 'Condición del vehículo',
      safety_issue: 'Problema de seguridad',
      unauthorized_charge: 'Cobro no autorizado',
      service_not_rendered: 'Servicio no prestado',
      excessive_wait: 'Espera excesiva',
      lost_item: 'Objeto perdido',
      other: 'Otro',
    };
    return t(key, { defaultValue: fallbacks[r] ?? otherLabel(t) });
  }, [t]);

  const resolutionLabel = useCallback((r: string): string => {
    const key = `disputes.resolution_${r === 'warning_issued' ? 'warning' : r}`;
    const fallbacks: Record<string, string> = {
      full_refund: 'Reembolso total',
      partial_refund: 'Reembolso parcial',
      credit: 'Crédito en la app',
      no_action: 'Sin acción / denegar',
      warning_issued: 'Advertencia emitida',
    };
    return t(key, { defaultValue: fallbacks[r] ?? otherLabel(t) });
  }, [t]);

  // Resolution form state
  const [resolution, setResolution] = useState<DisputeResolution>('full_refund');
  const [refundAmount, setRefundAmount] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [resolving, setResolving] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  // The refund an operator proposed for the selected dispute, waiting for an admin.
  // The proposal read, tagged with the dispute it belongs to (see `escalation` below).
  const [loadedEscalation, setLoadedEscalation] = useState<{ disputeId: string; row: DisputeEscalation } | null>(null);
  const [refundingEscalation, setRefundingEscalation] = useState(false);

  // Each tray read gets a number; only the newest one may change the rows, the error or the spinner.
  // Without it, a slow read of the previous filter replaced the current tab (TG-233).
  const trayRead = useRef(0);
  useEffect(() => () => { trayRead.current += 1; }, []);

  const fetchDisputes = useCallback(async () => {
    // Wait for the role: marketing reads the panel view, which leaves out evidence, refunds and notes.
    if (!ready) return;
    const read = ++trayRead.current;
    setLoading(true);
    setError(null);
    try {
      const params = { status: statusFilter === 'all' ? undefined : statusFilter, limit: 100 };
      const data = fullData
        ? await disputeService.getAllDisputes(params)
        : await panelReadService.getDisputes(params);
      if (read !== trayRead.current) return;
      setDisputes(data);
    } catch (err) {
      if (read !== trayRead.current) return;
      setDisputes([]);
      setError(getErrorMessage(err));
    } finally {
      if (read === trayRead.current) setLoading(false);
    }
  }, [statusFilter, fullData, ready]);

  // Actions await the server before refreshing: by then the filter may have changed, so they reload
  // through the latest `fetchDisputes`, never the one their render captured.
  const latestFetch = useRef(fetchDisputes);
  latestFetch.current = fetchDisputes;
  const refreshTray = useCallback(() => latestFetch.current(), []);

  useEffect(() => {
    void fetchDisputes();
  }, [fetchDisputes]);

  const selectedId = selected?.id ?? null;
  useEffect(() => {
    // Only this selection's read may set the proposal or show its error: a late read of an earlier
    // selection (A then B, or A, B and back to A) is dropped (TG-235).
    let current = true;
    setLoadedEscalation(null);
    if (!selectedId || !fullData) return;
    caseOpsService.getPendingEscalation(selectedId).then(
      (row) => {
        if (!current) return;
        setLoadedEscalation(row && row.dispute_id === selectedId ? { disputeId: selectedId, row } : null);
      },
      (err: unknown) => {
        if (current) showToast('error', getErrorMessage(err));
      },
    );
    return () => { current = false; };
  }, [selectedId, fullData, showToast]);

  // The team's notes are not in the row, which both parties read (00857): they are read apart. The
  // field stays closed until they are here, so a save never replaces notes nobody saw.
  const [notesOf, setNotesOf] = useState<{ disputeId: string; failed: boolean } | null>(null);
  const [notesRound, setNotesRound] = useState(0);
  /** Whether somebody typed since the notes were read: a new read never replaces a draft. */
  const notesTyped = useRef(false);
  useEffect(() => {
    let current = true;
    setNotesOf(null);
    notesTyped.current = false;
    if (!selectedId || !fullData) return;
    caseOpsService.getDisputeNotes(selectedId).then(
      (notes) => {
        if (!current) return;
        setAdminNotes(notes ?? '');
        setNotesOf({ disputeId: selectedId, failed: false });
      },
      () => { if (current) setNotesOf({ disputeId: selectedId, failed: true }); },
    );
    return () => { current = false; };
  }, [selectedId, fullData, notesRound]);
  const notesReady = notesOf?.disputeId === selectedId && !notesOf?.failed;
  const notesFailed = notesOf?.disputeId === selectedId && !!notesOf?.failed;

  // The proposal on screen and the one the refund button pays: only the selected dispute's, so a
  // proposal of another dispute never shows, not even in the render before the effect clears it.
  const escalation = fullData && loadedEscalation && loadedEscalation.disputeId === selectedId
    && loadedEscalation.row.dispute_id === selectedId ? loadedEscalation.row : null;

  // An action awaits the server while the person may pick another dispute. Its result only ever
  // touches the dispute it was started for: these leave any other selection, and its form, as they
  // are (TG-252). The form is reset only by handleSelect, so a draft never moves between disputes.
  /** Patch the selected dispute, if it is still `disputeId`. */
  const patchSelected = (disputeId: string, patch: Partial<PanelDispute>) =>
    setSelected((prev) => (prev && prev.id === disputeId ? { ...prev, ...patch } : prev));
  /** Close the detail, if it still shows `disputeId`. */
  const deselect = (disputeId: string) =>
    setSelected((prev) => (prev && prev.id === disputeId ? null : prev));

  /** After a refusal saying the dispute moved: drop that dispute if still selected and reload the tray. */
  const reloadIfStale = (err: unknown, disputeId: string) => {
    if (!isOpsStaleError(err)) return;
    deselect(disputeId);
    void refreshTray();
  };

  /** Goes up with every choice made by hand: the dispute of a link never replaces it. */
  const choices = useRef(0);

  const handleSelect = (d: PanelDispute) => {
    choices.current += 1;
    setSelected(d);
    setRefundAmount('');
    setResolutionNotes('');
    setResolution('full_refund');
    setFormErrors({});
  };

  // The new-dispute push opens /disputes?dispute=<id> (00865): show that dispute, whatever the tab.
  // Read from window.location, like the ticket of /support. The staff only: the push goes to them,
  // and marketing cannot read the table.
  const openLinked = useRef(handleSelect);
  openLinked.current = handleSelect;
  useEffect(() => {
    if (!ready || !fullData) return;
    const id = new URLSearchParams(window.location.search).get('dispute');
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return;
    let cancelled = false;
    const before = choices.current;
    const stale = () => cancelled || choices.current !== before;
    disputeService.getDisputeById(id).then(
      (dispute) => {
        if (stale()) return;
        if (dispute) openLinked.current(dispute as PanelDispute);
        else showToast('error', t('disputes.dispute_not_found', { defaultValue: 'Esa disputa ya no existe.' }));
      },
      (err: unknown) => { if (!stale()) showToast('error', getErrorMessage(err)); },
    );
    return () => { cancelled = true; };
  }, [ready, fullData, showToast, t]);

  const validateResolveForm = () => {
    const errors: Record<string, string> = {};
    if (!resolutionNotes.trim()) errors.resolutionNotes = t('disputes.notes_required', { defaultValue: 'Cuéntanos qué hiciste y por qué.' });
    if (resolution !== 'no_action' && resolution !== 'warning_issued') {
      const amt = parseInt(refundAmount || '0', 10);
      // A proposal needs an amount; an admin may still refund 0.
      if (isNaN(amt) || amt < (canRefund ? 0 : 1)) errors.refundAmount = t('disputes.amount_invalid', { defaultValue: 'El monto debe ser un número positivo.' });
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleResolve = async () => {
    if (!selected) return;
    if (!validateResolveForm()) return;
    const disputeId = selected.id;
    setResolving(true);
    try {
      if (resolution === 'no_action' || resolution === 'warning_issued') {
        // No money: the server resolves in the driver's favour and tells both parties. No amount is
        // sent, so a figure typed earlier under a refund option cannot be paid out.
        await caseOpsService.resolveDisputeWithoutRefund(selected.id, resolution, selected.status, resolutionNotes);
      } else {
        const amount = parseInt(refundAmount || '0', 10);
        const d = selected as unknown as { ride_final_fare_trc?: number; ride_estimated_fare_trc?: number };
        const maxRefund = d.ride_final_fare_trc ?? d.ride_estimated_fare_trc ?? 100000;
        if (amount > maxRefund) {
          showToast('warning', t('disputes.refund_limit', { max: formatTRC(maxRefund), defaultValue: 'El reembolso no puede superar {{max}}' }));
          setResolving(false);
          return;
        }
        if (!canRefund) {
          // The operator proposes it; an admin pays it from this same page.
          await caseOpsService.escalateDispute(selected.id, resolution as RefundResolution, amount, selected.status, resolutionNotes);
          deselect(disputeId);
          await refreshTray();
          showToast('success', t('disputes.toast_escalated', { defaultValue: 'Propuesta enviada. Un administrador decide el reembolso.' }));
          return;
        }
        await disputeService.resolveDispute(selected.id, adminUserId, resolution as RefundResolution, amount, resolutionNotes);
      }
      deselect(disputeId);
      // Refetch instead of patching in place: the server maps resolution →
      // status (warning_issued → resolved_driver, mig 00167), and a resolved
      // dispute must drop out of the active "Abiertas" tab.
      await refreshTray();
      showToast('success', t('disputes.toast_resolved', { defaultValue: 'Disputa resuelta' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      reloadIfStale(err, disputeId);
    } finally {
      setResolving(false);
    }
  };

  /** Admins: pay the proposal as it is on screen (the server refuses with amount_changed if it moved). */
  const handleRefundEscalation = async () => {
    if (!escalation) return;
    const disputeId = escalation.dispute_id;
    setRefundingEscalation(true);
    try {
      await caseOpsService.refundEscalation(escalation.id, escalation.suggested_trc);
      deselect(disputeId);
      await refreshTray();
      showToast('success', t('disputes.toast_resolved', { defaultValue: 'Disputa resuelta' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      reloadIfStale(err, disputeId);
    } finally {
      setRefundingEscalation(false);
    }
  };

  const handleAssignToMe = async () => {
    if (!selected) return;
    const disputeId = selected.id;
    try {
      // The server assigns it to the caller and tells both parties.
      await caseOpsService.takeDispute(disputeId, selected.status);
      patchSelected(disputeId, { status: 'under_review' as DisputeStatus, assigned_to: adminUserId });
      // Refetch so the dispute drops out of the "Abiertas" tab now that it
      // moved to under_review.
      await refreshTray();
      showToast('success', t('disputes.toast_assigned', { defaultValue: 'Asignada a ti' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      reloadIfStale(err, disputeId);
    }
  };

  const handleSaveAdminNotes = async () => {
    if (!selected) return;
    const disputeId = selected.id;
    const before = choices.current;
    try {
      await caseOpsService.saveDisputeNotes(disputeId, selected.status, adminNotes);
      // Picked again while it was saving: what was read then may be from before this save.
      if (choices.current !== before && !notesTyped.current) setNotesRound((round) => round + 1);
      showToast('success', t('disputes.toast_notes_saved', { defaultValue: 'Notas guardadas' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      reloadIfStale(err, disputeId);
    }
  };

  const renderList = () => {
    if (loading) {
      return (
        <div className="space-y-3 p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-surface-sunken p-3">
              <div className="h-9 w-9 animate-pulse rounded-xl bg-surface-elevated" />
              <div className="flex-1 space-y-1.5">
                <div className="h-3 w-3/4 animate-pulse rounded bg-surface-elevated" />
                <div className="h-2.5 w-1/3 animate-pulse rounded bg-surface-elevated" />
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
            icon={Scale}
            tone="danger"
            title={t('disputes.load_error_title', { defaultValue: 'No pudimos cargar las disputas' })}
            body={error}
            action={{ label: t('disputes.retry', { defaultValue: 'Reintentar' }), onClick: () => void fetchDisputes() }}
          />
        </div>
      );
    }
    if (disputes.length === 0) {
      return (
        <div className="p-6">
          <DataEmptyState
            icon={Scale}
            title={t('disputes.empty_title', { defaultValue: 'Sin disputas' })}
            body={t('disputes.empty_body', { defaultValue: 'No hay disputas abiertas en este alcance. Buen trabajo.' })}
          />
        </div>
      );
    }
    return (
      <ul className="divide-y divide-line">
        {disputes.map((d) => {
          const active = selected?.id === d.id;
          const sla = slaStatus(d.sla_resolution_deadline);
          const priorityClass = PRIORITY_CLASS[d.priority] ?? PRIORITY_CLASS.low!;
          return (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => handleSelect(d)}
                aria-current={active ? 'true' : undefined}
                className={`flex w-full items-start gap-[12px] px-[16px] py-3 text-left transition-colors ${
                  active ? 'bg-primary-500/[0.08]' : 'hover:bg-surface-sunken'
                }`}
              >
                <span
                  className={`flex h-[36px] w-[36px] flex-shrink-0 items-center justify-center rounded-xl ${
                    active ? 'bg-primary-500/15 text-primary-500' : 'bg-surface-sunken text-ink-muted'
                  }`}
                >
                  <Scale className="h-4 w-4" strokeWidth={1.9} />
                </span>
                <span className="min-w-0 flex-1">
                  {/* With enlarged text the state goes under the title instead of taking its room. */}
                  <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                    <span className="min-w-0 flex-[1_1_6rem] truncate text-[13px] font-medium text-ink">
                      {reasonLabel(d.reason)}
                    </span>
                    <StatusBadge domain="dispute" status={d.status} />
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-subtle">
                    <span
                      className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium ${priorityClass}`}
                    >
                      {priorityLabel(d.priority)}
                    </span>
                    {sla === 'expired' && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">
                        <AlertTriangle className="h-2.5 w-2.5" /> {t('disputes.sla_expired', { defaultValue: 'SLA vencido' })}
                      </span>
                    )}
                    {sla === 'warning' && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                        {t('disputes.sla_warning', { defaultValue: 'SLA < 6 h' })}
                      </span>
                    )}
                    <span className="font-mono">{d.ride_id.slice(0, 8)}…</span>
                    <span className="ml-auto">{formatAdminDate(d.created_at)}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  const canResolve =
    canAct &&
    selected &&
    selected.status !== 'resolved_rider' &&
    selected.status !== 'resolved_driver' &&
    selected.status !== 'closed';
  const isNumericResolution = resolution !== 'no_action' && resolution !== 'warning_issued';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('disputes.page_eyebrow', { defaultValue: 'Operación · disputas' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('disputes.title', { defaultValue: 'Disputas' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {!ready
              ? ''
              : canAct
                ? t('disputes.page_description', { defaultValue: 'Reclamos de pasajeros y conductores. Escucha ambas versiones antes de decidir.' })
                : t('panel_view.disputes_page_body', { defaultValue: 'Reclamos de pasajeros y conductores, con su estado y la respuesta de la otra parte.' })}
          </p>
        </div>
      </div>

      <FilterBar<Filter>
        sticky
        tabs={TABS}
        activeTab={statusFilter}
        onTabChange={(id) => {
          choices.current += 1;
          setStatusFilter(id);
          setSelected(null);
        }}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="admin-card overflow-hidden lg:col-span-2">
          <div className="border-b border-line px-4 py-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
              {t('disputes.tray_eyebrow', { defaultValue: 'Bandeja' })}
            </p>
            <h2 className="font-display text-title font-semibold text-ink">
              {t('disputes.tray_title', { defaultValue: 'Disputas' })} ({disputes.length})
            </h2>
          </div>
          <div className="max-h-[680px] overflow-y-auto">{renderList()}</div>
        </div>

        <div className="admin-card lg:col-span-3">
          {!selected ? (
            <div className="flex min-h-[480px] items-center justify-center p-6">
              <DataEmptyState
                icon={Scale}
                title={t('disputes.pick_title', { defaultValue: 'Elige una disputa' })}
                body={canAct
                  ? t('disputes.pick_body', { defaultValue: 'Selecciona un reclamo en la bandeja para ver los detalles y resolverlo.' })
                  : t('panel_view.disputes_pick_body', { defaultValue: 'Selecciona un reclamo en la bandeja para ver los detalles.' })}
              />
            </div>
          ) : (
            <div className="flex max-h-[680px] flex-col overflow-y-auto">
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-500/10 text-primary-500">
                  <Scale className="h-5 w-5" strokeWidth={1.8} />
                </span>
                <div className="flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                    {t('disputes.field_reason', { defaultValue: 'Motivo' })}
                  </p>
                  <h2 className="font-display text-title-md font-semibold text-ink">
                    {reasonLabel(selected.reason)}
                  </h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusBadge domain="dispute" status={selected.status} size="md" />
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      PRIORITY_CLASS[selected.priority] ?? PRIORITY_CLASS.low!
                    }`}
                  >
                    {priorityLabel(selected.priority)}
                  </span>
                </div>
              </div>

              <div className="grid gap-4 px-5 py-4 md:grid-cols-2">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                    {t('disputes.field_ride', { defaultValue: 'Viaje' })}
                  </p>
                  <p className="font-mono text-[12.5px] text-ink">{selected.ride_id}</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                    {t('disputes.field_created', { defaultValue: 'Creada' })}
                  </p>
                  <p className="text-[12.5px] text-ink">{formatAdminDate(selected.created_at)}</p>
                </div>
              </div>

              {!selected.assigned_to && canResolve && (
                <div className="px-5 pb-2">
                  <button
                    type="button"
                    onClick={handleAssignToMe}
                    className="rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1.5 text-[12px] font-medium text-primary-700 hover:bg-primary-500/15 dark:text-primary-400"
                  >
                    {t('disputes.assign_to_me', { defaultValue: 'Asignármela' })}
                  </button>
                </div>
              )}

              <section className="px-5 py-4">
                <h3 className="mb-2 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                  {t('disputes.rider_version', { defaultValue: 'Versión del pasajero' })}
                </h3>
                <div className="rounded-xl border border-line bg-surface-sunken p-4">
                  <p className="text-[13px] text-ink">{selected.description}</p>
                  {(selected.evidence_urls?.length ?? 0) > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(selected.evidence_urls ?? []).map((url, i) => (
                        <a
                          key={i}
                          href={url}
                          target="_blank"
                          rel="noopener"
                          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-muted hover:text-ink"
                        >
                          {t('disputes.evidence_label', { defaultValue: 'Evidencia' })} {i + 1}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="px-5 py-4">
                <h3 className="mb-2 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                  {t('disputes.driver_version', { defaultValue: 'Versión del conductor' })}
                </h3>
                <div className="rounded-xl border border-line bg-surface-sunken p-4">
                  {selected.respondent_message ? (
                    <>
                      <p className="text-[13px] text-ink">{selected.respondent_message}</p>
                      {(selected.respondent_evidence_urls?.length ?? 0) > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {(selected.respondent_evidence_urls ?? []).map((url, i) => (
                            <a
                              key={i}
                              href={url}
                              target="_blank"
                              rel="noopener"
                              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-muted hover:text-ink"
                            >
                              {t('disputes.evidence_label', { defaultValue: 'Evidencia' })} {i + 1}
                            </a>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-[12.5px] italic text-ink-subtle">
                      {t('disputes.no_driver_response', { defaultValue: 'Aún sin respuesta del conductor.' })}
                    </p>
                  )}
                </div>
              </section>

              {escalation && (
                <section className="px-5 pt-4">
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                    <h3 className="mb-1 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-amber-800 dark:text-amber-400">
                      {t('disputes.escalation_title', { defaultValue: 'Reembolso propuesto' })}
                    </h3>
                    <p className="font-display text-title font-semibold text-ink">
                      {formatTRC(escalation.suggested_trc)} · {resolutionLabel(escalation.resolution)}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[12.5px] text-ink-muted">{escalation.reason}</p>
                    <p className="mt-1 text-[11px] text-ink-subtle">{formatAdminDate(escalation.escalated_at)}</p>
                    {canRefund ? (
                      <div className="mt-3 flex justify-end">
                        <button
                          type="button"
                          onClick={() => void handleRefundEscalation()}
                          disabled={refundingEscalation}
                          className="rounded-full bg-ink px-4 py-1.5 text-[12px] font-medium text-surface hover:opacity-90 disabled:opacity-50"
                        >
                          {refundingEscalation
                            ? t('disputes.resolving', { defaultValue: 'Resolviendo…' })
                            : t('disputes.escalation_refund_button', { defaultValue: 'Reembolsar lo sugerido' })}
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 text-[12px] text-ink-muted">
                        {t('disputes.escalation_waiting', { defaultValue: 'Esperando a un administrador.' })}
                      </p>
                    )}
                  </div>
                </section>
              )}

              {canResolve && (
                <section className="px-5 py-4">
                  <div className="rounded-xl border border-primary-500/20 bg-primary-500/5 p-4">
                    <h3 className="mb-3 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-primary-700 dark:text-primary-400">
                      {t('disputes.resolve_title', { defaultValue: 'Resolver' })}
                    </h3>
                    <div className="flex flex-col gap-3">
                      <label className="flex flex-col gap-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                          {t('disputes.resolve_type_label', { defaultValue: 'Tipo de resolución' })}
                        </span>
                        <select
                          value={resolution}
                          onChange={(e) => setResolution(e.target.value as DisputeResolution)}
                          className="h-9 rounded-lg border border-line bg-surface px-2 text-[13px] text-ink focus:border-primary-500 focus:outline-none"
                        >
                          {RESOLUTION_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {resolutionLabel(r)}
                            </option>
                          ))}
                        </select>
                      </label>

                      {isNumericResolution && (
                        <label className="flex flex-col gap-1">
                          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                            {t('disputes.refund_amount_label', { defaultValue: 'Monto de reembolso (TriciCoin)' })}
                          </span>
                          <input
                            type="number"
                            value={refundAmount}
                            onChange={(e) => {
                              setRefundAmount(e.target.value);
                              setFormErrors((p) => {
                                const { refundAmount: _r, ...rest } = p;
                                return rest;
                              });
                            }}
                            placeholder="0"
                            className={`h-9 rounded-lg border bg-surface px-2 text-[13px] text-ink focus:outline-none ${
                              formErrors.refundAmount
                                ? 'border-red-500 focus:border-red-500'
                                : 'border-line focus:border-primary-500'
                            }`}
                          />
                          {formErrors.refundAmount && (
                            <span className="text-[11px] text-red-500">
                              {formErrors.refundAmount}
                            </span>
                          )}
                        </label>
                      )}

                      <label className="flex flex-col gap-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                          {t('disputes.resolve_notes_label', { defaultValue: 'Notas de resolución' })} <span className="normal-case text-red-500">*</span>
                        </span>
                        <textarea
                          rows={3}
                          value={resolutionNotes}
                          onChange={(e) => {
                            setResolutionNotes(e.target.value);
                            setFormErrors((p) => {
                              const { resolutionNotes: _r, ...rest } = p;
                              return rest;
                            });
                          }}
                          placeholder={t('disputes.resolve_notes_placeholder', { defaultValue: '¿Qué decidiste y por qué?' })}
                          className={`rounded-lg border bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-subtle focus:outline-none ${
                            formErrors.resolutionNotes
                              ? 'border-red-500 focus:border-red-500'
                              : 'border-line focus:border-primary-500'
                          }`}
                        />
                        <span className="text-[11px] text-ink-muted">
                          {t('disputes.resolution_notes_public', { defaultValue: 'El pasajero y el conductor leen este texto.' })}
                        </span>
                        {formErrors.resolutionNotes && (
                          <span className="text-[11px] text-red-500">
                            {formErrors.resolutionNotes}
                          </span>
                        )}
                      </label>

                      <div className="flex justify-end">
                        <button
                          onClick={() => void handleResolve()}
                          disabled={resolving || !resolutionNotes.trim()}
                          className="rounded-full bg-ink px-4 py-1.5 text-[12px] font-medium text-surface hover:opacity-90 disabled:opacity-50"
                        >
                          {resolving
                            ? t('disputes.resolving', { defaultValue: 'Resolviendo…' })
                            : resolution === 'no_action'
                              ? t('disputes.deny_button', { defaultValue: 'Denegar' })
                              : isNumericResolution && !canRefund
                                ? t('disputes.escalate_button', { defaultValue: 'Escalar con monto sugerido' })
                                : t('disputes.resolve_button', { defaultValue: 'Resolver' })}
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {(selected.status === 'resolved_rider' || selected.status === 'resolved_driver') &&
                selected.resolution && (
                  <section className="px-5 py-4">
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
                      <h3 className="font-display text-title-sm font-semibold text-ink">
                        {resolutionLabel(selected.resolution)}
                      </h3>
                      {selected.refund_amount_trc != null && selected.refund_amount_trc > 0 && (
                        <p className="mt-1 text-[12.5px] text-emerald-700 dark:text-emerald-400">
                          {t('disputes.refund_suffix', { defaultValue: 'Reembolso:' })} {formatTRC(selected.refund_amount_trc)}
                        </p>
                      )}
                      {selected.resolution_notes && (
                        <p className="mt-1 text-[12.5px] text-ink-muted">
                          {selected.resolution_notes}
                        </p>
                      )}
                    </div>
                  </section>
                )}

              {fullData && notesFailed ? (
                <section className="px-5 py-4">
                  <h3 className="mb-2 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                    {t('disputes.admin_notes_title', { defaultValue: 'Notas internas' })}
                  </h3>
                  <p role="alert" className="text-[12.5px] text-ink-muted">
                    {t('disputes.admin_notes_load_error', { defaultValue: 'No pudimos leer las notas internas.' })}
                  </p>
                  <button
                    onClick={() => setNotesRound((round) => round + 1)}
                    className="mt-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-surface-sunken"
                  >
                    {t('disputes.admin_notes_retry', { defaultValue: 'Leer las notas de nuevo' })}
                  </button>
                </section>
              ) : canAct ? (
                <section className="px-5 py-4">
                  <h3 className="mb-2 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                    {t('disputes.admin_notes_title', { defaultValue: 'Notas internas' })}
                  </h3>
                  <textarea
                    value={notesReady ? adminNotes : ''}
                    disabled={!notesReady}
                    onChange={(e) => { notesTyped.current = true; setAdminNotes(e.target.value); }}
                    placeholder={t('disputes.admin_notes_placeholder', { defaultValue: 'Detalles de gestión, contactos, próximos pasos…' })}
                    className="min-h-[80px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-none"
                  />
                  <div className="mt-2 flex justify-end">
                    <button
                      onClick={() => void handleSaveAdminNotes()}
                      disabled={!notesReady}
                      className="disabled:opacity-50 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-surface-sunken"
                    >
                      {t('disputes.save_notes', { defaultValue: 'Guardar notas' })}
                    </button>
                  </div>
                </section>
              ) : fullData ? (
                // Read-only: the full detail without cases.act. Marketing's view has no notes.
                <section className="px-5 py-4">
                  <h3 className="mb-2 font-mono text-eyebrow font-semibold uppercase tracking-[0.18em] text-ink-subtle">
                    {t('disputes.admin_notes_title', { defaultValue: 'Notas internas' })}
                  </h3>
                  {!notesReady ? null : adminNotes.trim() ? (
                    <p className="whitespace-pre-wrap break-words rounded-xl border border-line bg-surface-sunken px-3 py-2 text-[13px] text-ink">
                      {adminNotes}
                    </p>
                  ) : (
                    <p className="text-[12.5px] italic text-ink-subtle">
                      {t('disputes.admin_notes_empty', { defaultValue: 'Sin notas internas.' })}
                    </p>
                  )}
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
