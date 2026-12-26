'use client';

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { corporateService, fleetService, onboardingService, walletService } from '@tricigo/api';
import { formatTriciCoin, getErrorMessage, type CompanyOpenRides } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { useAdminUser } from '@/lib/useAdminUser';
import { usePanelCan } from '@/lib/usePanelCan';
import { isOpsStaleError, opsErrorMessage, wasRefused } from '@/lib/opsErrors';
import { isReasonValid } from '@/lib/actionReason';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { contactWasErased } from '../contactWasErased';
import { formatAdminDate } from '@/lib/formatDate';
import { CORPORATE_ROLE_LABEL, SERVICE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { getStatusLabel } from '@/lib/status-registry';
import { FleetReview } from '@/components/FleetReview';
import type {
  CorporateAccount,
  CorporateAccountStatus,
  CorporateEmployeeWithUser,
  CorporateRide,
} from '@tricigo/types';

const statusClasses: Record<CorporateAccountStatus, string> = {
  pending: 'bg-yellow-100 text-yellow-800',
  approved: 'bg-green-100 text-green-800',
  suspended: 'bg-red-100 text-red-800',
  rejected: 'bg-surface-sunken text-ink-muted',
};

/** Another company is another page: nothing typed, open or on its way for one reaches the next. */
export default function BusinessDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <BusinessDetail key={id} id={id} />;
}

function BusinessDetail({ id }: { id: string }) {
  const { t } = useTranslation('admin');
  const { can, ready } = usePanelCan();
  // A fleet account is fleets.review, a corporate client account corporate.clients (00668).
  const canReviewAccount = (isFleet: boolean) => (isFleet ? can('fleets.review') : can('corporate.clients'));
  const { showToast } = useToast();
  const router = useRouter();
  const { userId: adminUserId } = useAdminUser();

  const [account, setAccount] = useState<CorporateAccount | null>(null);
  const [hasFleet, setHasFleet] = useState(false);
  const [employees, setEmployees] = useState<CorporateEmployeeWithUser[]>([]);
  const [rides, setRides] = useState<CorporateRide[]>([]);
  const [balance, setBalance] = useState<{ available: number; held: number }>({ available: 0, held: 0 });
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  const [commissionInput, setCommissionInput] = useState<string>('');
  const [savingCommission, setSavingCommission] = useState(false);

  const isFleet = Boolean(account?.is_fleet_owner || hasFleet);
  const request = useRequestDetails(ready && can('corporate.clients') && !isFleet ? account : null, adminUserId);
  const decision = request.details && request.details !== 'failed' && 'resolution' in request.details ? request.details : null;

  // The account on the page is older than what the server already knows: somebody decided between its
  // read and the one of its request, or a decision was just made, refused or left without an answer.
  // Its contact and its buttons do not hold any more, also if it cannot be read again.
  const [changed, setChanged] = useState<CorporateAccount | null>(null);
  const decidedMeanwhile = account?.status === 'pending' && decision !== null;
  const outdated = decidedMeanwhile || (account !== null && account === changed);

  const closeReject = () => { setShowRejectModal(false); setRejectReason(''); };
  const closeSuspend = () => { setShowSuspendModal(false); setSuspendReason(''); };

  // What suspending it does to its rides, read when the window opens (00855). Null: the server has no rule for them yet.
  const [openRides, setOpenRides] = useState<CompanyOpenRides | 'loading' | 'failed' | null>(null);
  useEffect(() => {
    if (!showSuspendModal || !id) return;
    let left = false;
    setOpenRides('loading');
    corporateService.getOpenRides(id).then(
      (rides) => { if (!left) setOpenRides(rides); },
      () => { if (!left) setOpenRides('failed'); },
    );
    return () => { left = true; };
  }, [showSuspendModal, id]);
  const suspendRides = openRides === 'loading' ? t('businesses.suspend_rides_loading')
    : openRides === 'failed' ? t('businesses.suspend_rides_failed')
    : openRides ? [
      ...(openRides.to_cancel > 0 ? [t('businesses.suspend_cancels', { count: openRides.to_cancel })] : []),
      ...(openRides.to_pay > 0 ? [t('businesses.suspend_pays', { count: openRides.to_pay })] : []),
    ].join('\n') || t('businesses.suspend_no_rides')
    : undefined;

  async function fetchData() {
    if (!id) return;
    setLoading(true);
    try {
      const [acc, emps, rds, bal, withFleet] = await Promise.all([
        corporateService.getAccount(id),
        corporateService.getEmployees(id, 0, 50),
        corporateService.getCorporateRides(id, 0, 20),
        walletService.getCorporateBalance(id),
        fleetService.getAccountIdsWithFleet([id]),
      ]);
      setAccount(acc);
      setHasFleet(withFleet.has(id));
      setEmployees(emps);
      setRides(rds);
      setBalance(bal);
      setCommissionInput(
        acc?.commission_percent !== null && acc?.commission_percent !== undefined
          ? String(acc.commission_percent)
          : '',
      );
    } catch (err) {
      // Error handled by UI
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchData(); }, [id]);

  // Once on its own, since a decision it knows stays: if that read fails, or the server keeps saying
  // two things, the person asks for the next one. Before the paint, so the failure is not announced
  // ahead of time.
  useLayoutEffect(() => {
    if (!decidedMeanwhile) return;
    closeReject();
    void fetchData();
  }, [decidedMeanwhile]);

  async function reload() {
    setChanged(account);
    await fetchData();
  }

  async function refused(err: unknown) {
    showToast('error', opsErrorMessage(err, t));
    const stale = isOpsStaleError(err);
    if (stale) {
      setShowRejectModal(false);
      setShowSuspendModal(false);
    }
    if (stale || !wasRefused(err)) await reload();
  }

  async function handleApprove() {
    if (!id || !adminUserId || !account) return;
    setActionLoading(true);
    try {
      // A fleet request goes through ops_review_fleet_account (00672), which operators share;
      // a corporate client stays with corporateService (admins).
      if (hasFleet) await onboardingService.reviewFleetAccount(id, 'approved', account.status);
      else await corporateService.approveAccount(id, adminUserId);
      await reload();
      showToast('success', t('businesses.approved_success', { defaultValue: 'Empresa aprobada' }));
    } catch (err) {
      await refused(err);
    } finally { setActionLoading(false); }
  }

  async function handleReject() {
    if (!id || !adminUserId || !account || actionLoading || !isReasonValid(rejectReason)) return;
    setActionLoading(true);
    try {
      if (hasFleet) await onboardingService.reviewFleetAccount(id, 'rejected', account.status, rejectReason.trim());
      else await corporateService.rejectAccount(id, adminUserId, rejectReason.trim());
      closeReject();
      await reload();
      showToast('success', t('businesses.rejected_success', { defaultValue: 'Empresa rechazada' }));
    } catch (err) {
      await refused(err);
    } finally { setActionLoading(false); }
  }

  async function handleSuspend() {
    if (!id || !adminUserId || actionLoading || !isReasonValid(suspendReason)) return;
    setActionLoading(true);
    try {
      await corporateService.suspendAccount(id, adminUserId, suspendReason.trim());
      closeSuspend();
      await reload();
      showToast('success', t('businesses.suspended_success', { defaultValue: 'Empresa suspendida' }));
    } catch (err) {
      await refused(err);
    } finally { setActionLoading(false); }
  }

  async function handleReactivate() {
    if (!id || !adminUserId) return;
    setActionLoading(true);
    try {
      // reactivateAccount (not approveAccount): also clears suspended_at /
      // suspended_reason and logs the 'reactivate_corporate' admin action.
      await corporateService.reactivateAccount(id, adminUserId);
      await reload();
      showToast('success', t('businesses.reactivated_success', { defaultValue: 'Empresa reactivada' }));
    } catch (err) {
      await refused(err);
    } finally { setActionLoading(false); }
  }

  async function handleSaveCommission() {
    if (!id || !adminUserId) return;
    const trimmed = commissionInput.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    if (value !== null && (Number.isNaN(value) || value < 0 || value > 15)) {
      showToast('error', t('businesses.commission_invalid', { defaultValue: 'Comisión inválida (0–15%)' }));
      return;
    }
    setSavingCommission(true);
    try {
      await corporateService.setCommissionPercent(id, value, adminUserId);
      await fetchData();
      showToast('success', value === null
        ? t('businesses.commission_reverted', { defaultValue: 'La comisión volvió a la general' })
        : t('businesses.commission_updated', { value, defaultValue: 'Comisión actualizada a {{value}}%' }));
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setSavingCommission(false);
    }
  }

  if (loading) {
    return <div className="text-center py-12 text-ink-muted">{t('common.loading', { defaultValue: 'Cargando...' })}</div>;
  }

  if (!account) {
    return <div className="text-center py-12 text-ink-muted">{t('businesses.not_found', { defaultValue: 'Empresa no encontrada' })}</div>;
  }

  const budgetPct = account.monthly_budget_trc > 0
    ? Math.round((account.current_month_spent / account.monthly_budget_trc) * 100)
    : 0;

  return (
    <div className="space-y-6">
      <AdminBreadcrumb items={[{ label: t('sidebar.businesses'), href: '/businesses' }, { label: account.name }]} />

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-3">
            {account.name}
            {!outdated && (
              <span className={`px-2 py-1 rounded-full text-xs font-medium ${statusClasses[account.status]}`}>
                {getStatusLabel('corporate', account.status, t)}
              </span>
            )}
          </h1>
        </div>

        {/* Actions */}
        {!outdated && <div className="flex gap-2">
          {canReviewAccount(isFleet) && account.status === 'pending' && (
            <>
              <button
                className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50"
                onClick={handleApprove}
                disabled={actionLoading}
              >
                {t('businesses.approve')}
              </button>
              <button
                className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                onClick={() => setShowRejectModal(true)}
                disabled={actionLoading}
              >
                {t('businesses.reject')}
              </button>
            </>
          )}
          {can('corporate.clients') && account.status === 'approved' && (
            <button
              className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-medium hover:bg-red-700 disabled:opacity-50"
              onClick={() => setShowSuspendModal(true)}
              disabled={actionLoading}
            >
              {t('businesses.suspend')}
            </button>
          )}
          {can('corporate.clients') && account.status === 'suspended' && (
            <button
              className="px-4 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50"
              onClick={handleReactivate}
              disabled={actionLoading}
            >
              {t('businesses.reactivate')}
            </button>
          )}
        </div>}
      </div>

      {outdated && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-elevated p-5 text-sm">
          <p>{t('businesses.outdated')}</p>
          <button type="button" className="rounded-lg border border-line px-3 py-1.5 font-medium" onClick={() => { void fetchData(); }}>{t('common.retry')}</button>
        </div>
      )}

      {request.readable && (!outdated || decision) && (
        <BusinessRequestDetails details={request.details} pending={account.status === 'pending'} onRetry={request.retry} />
      )}

      {/* Info cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Contact */}
        <div className="bg-surface-elevated border-line rounded-xl p-5">
          <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.contact', { defaultValue: 'Contacto' })}</h3>
          {!outdated && account.contact_phone && <p className="font-medium">{account.contact_phone}</p>}
          {!outdated && account.contact_email && <p className="text-sm text-ink-muted">{account.contact_email}</p>}
          {(outdated || (!account.contact_phone && !account.contact_email)) && (
            <p className="text-sm text-ink-muted">
              {decision?.contact_erased ?? contactWasErased(account, isFleet) ? t('businesses.contact_erased') : outdated ? '—' : t('businesses.contact_none')}
            </p>
          )}
          {account.tax_id && <p className="text-sm text-ink-muted mt-1">{t('businesses.tax_id', { id: account.tax_id, defaultValue: 'NIT: {{id}}' })}</p>}
          <p className="text-xs text-ink-subtle mt-2">{t('common.created_at', { defaultValue: 'Creado' })}: {formatAdminDate(account.created_at)}</p>
        </div>

        {/* Wallet */}
        <div className="bg-surface-elevated border-line rounded-xl p-5">
          <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.wallet_title')}</h3>
          <p className="text-2xl font-bold">{formatTriciCoin(balance.available)}</p>
          <p className="text-xs text-ink-muted">{t('businesses.held', { defaultValue: 'Retenido' })}: {formatTriciCoin(balance.held)}</p>
          {account.monthly_budget_trc > 0 && (
            <div className="mt-3">
              <div className="flex justify-between text-xs text-ink-muted mb-1">
                <span>{t('businesses.budget_usage')}</span>
                <span>{budgetPct}%</span>
              </div>
              <div className="h-2 bg-surface-sunken rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${budgetPct > 90 ? 'bg-red-500' : 'bg-primary-500'}`}
                  style={{ width: `${Math.min(100, budgetPct)}%` }}
                />
              </div>
              <p className="text-xs text-ink-muted mt-1">
                {formatTriciCoin(account.current_month_spent)} / {formatTriciCoin(account.monthly_budget_trc)}
              </p>
            </div>
          )}
        </div>

        {/* Policies */}
        <div className="bg-surface-elevated border-line rounded-xl p-5">
          <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.policy_title')}</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-muted">{t('businesses.per_ride_cap', { defaultValue: 'Máximo/viaje' })}</span>
              <span className="font-medium">
                {account.per_ride_cap_trc > 0 ? formatTriciCoin(account.per_ride_cap_trc) : t('businesses.unlimited', { defaultValue: 'Ilimitado' })}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-muted">{t('businesses.services', { defaultValue: 'Servicios' })}</span>
              <span className="font-medium">
                {account.allowed_service_types.length > 0 ? account.allowed_service_types.map((s) => labelFor(t, SERVICE_TYPE_LABEL, s)).join(', ') : t('businesses.all', { defaultValue: 'Todos' })}
              </span>
            </div>
            {account.allowed_hours_start && account.allowed_hours_end && (
              <div className="flex justify-between">
                <span className="text-ink-muted">{t('businesses.hours', { defaultValue: 'Horario' })}</span>
                <span className="font-medium">{account.allowed_hours_start} - {account.allowed_hours_end}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Commission override */}
      <div className="bg-surface-elevated border-line rounded-xl p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-sm font-medium text-ink-muted mb-1">{t('businesses.variable_commission', { defaultValue: 'Comisión variable' })}</h3>
            <p className="text-xs text-ink-muted max-w-md">
              {t('businesses.commission_hint')}
            </p>
          </div>
          {can('corporate.clients') && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={15}
                step={0.5}
                className="w-24 border rounded-lg px-3 py-2 text-sm font-mono"
                placeholder="—"
                value={commissionInput}
                aria-label="Comisión por viaje (%)"
                onChange={(e) => setCommissionInput(e.target.value)}
              />
              <span className="text-sm text-ink-muted">%</span>
              <button
                className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium disabled:opacity-50"
                onClick={handleSaveCommission}
                disabled={savingCommission}
              >
                {savingCommission ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          )}
        </div>
        {account.commission_percent !== null && account.commission_percent !== undefined && (
          <p className="mt-2 text-xs text-emerald-700">
            {t('businesses.current_commission', { value: account.commission_percent, diff: (15 - account.commission_percent).toFixed(1) })}
          </p>
        )}
      </div>

      {/* Fleet review: an account with a driver_fleets row, or one an admin
          flagged. A fleet request sent from the app is only flagged once
          approved, and its drivers have to be reviewed before that. */}
      {(account.is_fleet_owner || hasFleet) && (
        <div className="bg-surface-elevated border-line rounded-xl p-5">
          <h3 className="text-sm font-medium text-ink-muted mb-3">Flota — conductores</h3>
          <FleetReview corporateAccountId={account.id} canReview={can('fleets.review')} />
        </div>
      )}

      {/* Employees */}
      <div className="bg-surface-elevated border-line rounded-xl p-5">
        <h3 className="text-sm font-medium text-ink-muted mb-3">
          {t('businesses.employees_title')} ({employees.length})
        </h3>
        {employees.length === 0 ? (
          <p className="text-sm text-ink-subtle">{t('businesses.no_employees', { defaultValue: 'Sin empleados' })}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-ink-muted">
                <th className="pb-2">{t('common.name', { defaultValue: 'Nombre' })}</th>
                <th className="pb-2">{t('common.phone', { defaultValue: 'Teléfono' })}</th>
                <th className="pb-2">{t('common.role', { defaultValue: 'Rol' })}</th>
                <th className="pb-2">{t('common.status', { defaultValue: 'Estado' })}</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.id} className="border-b last:border-0">
                  <td className="py-2">{emp.users?.full_name ?? '-'}</td>
                  <td className="py-2 text-ink-muted">{emp.users?.phone ?? '-'}</td>
                  <td className="py-2">
                    <span className={`px-2 py-0.5 rounded text-xs ${emp.role === 'admin' ? 'bg-purple-100 text-purple-700' : 'bg-blue-50 text-blue-700'}`}>
                      {labelFor(t, CORPORATE_ROLE_LABEL, emp.role)}
                    </span>
                  </td>
                  <td className="py-2">
                    <span className={`px-2 py-0.5 rounded text-xs ${emp.is_active ? 'bg-green-100 text-green-700' : 'bg-surface-sunken text-ink-muted'}`}>
                      {emp.is_active ? t('common.active', { defaultValue: 'Activo' }) : t('common.inactive', { defaultValue: 'Inactivo' })}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Recent corporate rides */}
      <div className="bg-surface-elevated border-line rounded-xl p-5">
        <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.rides_title')}</h3>
        {rides.length === 0 ? (
          <p className="text-sm text-ink-subtle">{t('businesses.no_rides', { defaultValue: 'Sin viajes corporativos' })}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-ink-muted">
                <th className="pb-2">{t('common.date', { defaultValue: 'Fecha' })}</th>
                <th className="pb-2">{t('businesses.fare', { defaultValue: 'Tarifa' })}</th>
              </tr>
            </thead>
            <tbody>
              {rides.map((ride) => (
                <tr key={ride.id} className="border-b last:border-0">
                  <td className="py-2 text-ink-muted">{formatAdminDate(ride.created_at)}</td>
                  <td className="py-2 font-mono">{formatTriciCoin(ride.fare_trc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Reject modal */}
      <AdminDialog
        open={showRejectModal && !outdated && account.status === 'pending'}
        title={t('businesses.reject')}
        onClose={closeReject}
        busy={actionLoading}
        actions={
          <>
            <DialogButton onClick={closeReject} disabled={actionLoading}>{t('common.cancel')}</DialogButton>
            <DialogButton tone="danger" onClick={handleReject} disabled={actionLoading || !isReasonValid(rejectReason)}>{t('businesses.reject')}</DialogButton>
          </>
        }
      >
        <textarea
          className="w-full rounded-lg border border-line-strong bg-surface p-3 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm"
          rows={3}
          placeholder={t('businesses.reject_reason', { defaultValue: 'Motivo del rechazo' })}
          aria-label={t('businesses.reject_reason', { defaultValue: 'Motivo del rechazo' })}
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          disabled={actionLoading}
        />
        {/* Only what the server says it does (00812). If it did not answer, that it can happen. */}
        {request.readable && (request.details === undefined || request.details === 'failed' || (request.details && 'erased_on_decision' in request.details)) && (
          <p className="mt-4 text-sm text-ink-muted">
            {t(request.details && request.details !== 'failed' ? 'businesses.reject_erases' : 'businesses.reject_may_erase')}
          </p>
        )}
      </AdminDialog>

      {/* Suspend modal */}
      <AdminDialog
        open={showSuspendModal && !outdated && account.status === 'approved'}
        title={t('businesses.suspend')}
        description={suspendRides}
        onClose={closeSuspend}
        busy={actionLoading}
        actions={
          <>
            <DialogButton onClick={closeSuspend} disabled={actionLoading}>{t('common.cancel')}</DialogButton>
            <DialogButton tone="danger" onClick={handleSuspend} disabled={actionLoading || !isReasonValid(suspendReason)}>{t('businesses.suspend')}</DialogButton>
          </>
        }
      >
        <textarea
          className="w-full rounded-lg border border-line-strong bg-surface p-3 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm"
          rows={3}
          placeholder={t('businesses.suspend_reason', { defaultValue: 'Motivo de la suspensión' })}
          aria-label={t('businesses.suspend_reason', { defaultValue: 'Motivo de la suspensión' })}
          value={suspendReason}
          onChange={(e) => setSuspendReason(e.target.value)}
          disabled={actionLoading}
        />
      </AdminDialog>
    </div>
  );
}

type RequestDetails = Awaited<ReturnType<typeof corporateService.getRequestDetails>>;

type RequestDecision = Extract<NonNullable<RequestDetails>, { resolution: unknown }>;

/**
 * What the server says of the request of a company, for the account as it was read and for this
 * person: with another one of either, the answer of before is gone at once. A decision is final, so
 * for the same person it stays, also when the next read fails.
 */
function useRequestDetails(account: CorporateAccount | null, reviewerId: string | null | undefined) {
  const [answer, setAnswer] = useState<{ of: object; details: RequestDetails | 'failed' }>();
  const [decided, setDecided] = useState<{ to: string; decision: RequestDecision }>();
  const [attempt, setAttempt] = useState(0);
  const key = useMemo(() => (account && reviewerId ? { account, reviewerId, attempt } : null), [account, reviewerId, attempt]);
  useEffect(() => {
    if (!key) return;
    let current = true;
    const answered = (details: RequestDetails | 'failed') => {
      if (!current) return;
      setAnswer({ of: key, details });
      if (details && details !== 'failed' && 'resolution' in details) setDecided({ to: key.reviewerId, decision: details });
    };
    corporateService.getRequestDetails(key.account.id).then(answered, () => answered('failed'));
    return () => { current = false; };
  }, [key]);
  return {
    /** The person may read it. `details` is undefined until the server answers. */
    readable: key !== null,
    details: !key ? undefined : decided?.to === key.reviewerId ? decided.decision : answer?.of === key ? answer.details : undefined,
    retry: () => setAttempt((n) => n + 1),
  };
}

function BusinessRequestDetails({ details, pending, onRetry }: { details: RequestDetails | 'failed' | undefined; pending: boolean; onRetry: () => void }) {
  const { t } = useTranslation('admin');
  const unknown = t('businesses.request.unknown');
  if (details && details !== 'failed' && 'resolution' in details) {
    const date = formatAdminDate(details.resolved_at);
    return (
      <section className="bg-surface-elevated border-line rounded-xl p-5 text-sm">
        <h3 className="text-base font-medium mb-3">{t('businesses.request.title')}</h3>
        <p data-testid="request-decision">
          {details.resolved_by_name
            ? t(`businesses.request.${details.resolution}_by`, { date, name: details.resolved_by_name })
            : t(`businesses.request.${details.resolution}`, { date })}
        </p>
        <p className="mt-1 text-ink-muted">
          {t(details.contact_erased ? 'businesses.request.erased_all' : 'businesses.request.erased_form')}
        </p>
      </section>
    );
  }
  // A company decided before 00812 is applied has nothing to show here.
  if (!pending && !details) return null;
  const form = details && details !== 'failed' && 'contact_name' in details ? details : null;
  return (
    <section className="bg-surface-elevated border-line rounded-xl p-5">
      <h3 className="font-medium mb-3">{t('businesses.request.title')}</h3>
      {details === undefined ? (
        <p role="status">{t('businesses.request.loading')}</p>
      ) : details === 'failed' ? (
        <div role="alert">
          {t('businesses.request.failed')}{' '}
          <button type="button" className="underline" onClick={onRetry}>{t('businesses.request.retry')}</button>
        </div>
      ) : form === null ? (
        <p>{t('businesses.request.empty')}</p>
      ) : (
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {([
            ['contact', form.contact_name],
            ['sector', form.sector && t(`businesses.request.${form.sector}`)],
            ['size', form.employees_count_range],
            ['rides', form.estimated_rides_per_month],
            ['payment', form.preferred_payment && t(`businesses.request.${form.preferred_payment}`)],
            ['invoice', form.requires_invoice == null ? null
              : t(form.requires_invoice ? 'businesses.request.yes' : 'businesses.request.no')],
            ['comments', form.comments],
          ] as const).map(([label, value]) => (
            <div key={label} className={label === 'comments' ? 'col-span-full min-w-0' : 'min-w-0'}>
              <dt className="text-ink-muted">{t(`businesses.request.${label}`)}</dt>
              <dd className="whitespace-pre-wrap break-words" data-testid={`request-${label}`}>{value ?? unknown}</dd>
            </div>
          ))}
        </dl>
      )}
      {details && details !== 'failed' && details.erased_on_decision && (
        <p className="mt-4 border-t border-line pt-3 text-xs text-ink-muted">{t('businesses.request.erase_hint')}</p>
      )}
    </section>
  );
}
