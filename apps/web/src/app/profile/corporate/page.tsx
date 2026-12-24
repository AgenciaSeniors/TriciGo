'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { AppError, corporateService, paymentService, invoiceService, walletService, type CorporateRequestOutcome } from '@tricigo/api';
import { CORPORATE_RIDE_KINDS, corporateAllowedKinds, getErrorMessage, formatTRC, cubaTimeZone, formatPhoneForDisplay } from '@tricigo/utils';
import type { CorporateAccount, CorporateEmployeeRole, CorporateEmployeeWithUser, EmployeeReport, CorporateBillingSummary, CorporateRide } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import CorporateRequestForm from './CorporateRequestForm';
import { corporateRequests, requestResultKeys } from '@/lib/corporateRequests';
import { RechargePending } from '@/components/RechargePending';
import { useRechargeResult } from '@/hooks/useRechargeResult';
import { redirectToLogin } from '@/lib/loginReturn';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { DISABLED_BUTTON_STYLE, TIME_INPUT_STYLE } from '@/components/FormField';

// Keys of the web namespace, translated where the services render (serviceLabel).
const SERVICE_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  triciclo_basico: { labelKey: 'corporate.service_triciclo_basico', defaultLabel: 'Triciclo' },
  triciclo_premium: { labelKey: 'corporate.service_triciclo_premium', defaultLabel: 'Triciclo Premium' },
  moto_standard: { labelKey: 'corporate.service_moto_standard', defaultLabel: 'Moto' },
  auto_standard: { labelKey: 'corporate.service_auto_standard', defaultLabel: 'Auto' },
  auto_confort: { labelKey: 'corporate.service_auto_confort', defaultLabel: 'Confort' },
  mensajeria: { labelKey: 'corporate.service_mensajeria', defaultLabel: 'Mensajería' },
};

type AccountWithMeta = CorporateAccount & {
  role: CorporateEmployeeRole | null;
};
const NO_ACCOUNTS: AccountWithMeta[] = [];
/** `of`: the month these figures were read for. They are not the ones of another month. */
type CompanyMonth = { of: string; summary: CorporateBillingSummary; rides: CorporateRide[] };
/** The month getBillingSummary reads, on this browser's clock. */
const monthNow = () => {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth()}`;
};
type RequestBranch = 'loading' | 'list' | 'confirmed' | 'approved' | 'pending' | 'rejected' | 'form' | 'hidden';

/** `lastKnown`: a newer read failed after this one, and the page says so. */
type CompanyBalance = { amount: number | null; lastKnown: boolean };

/**
 * The company's balance, or null when it could not be read: never a balance of
 * 0 (TG-454). A 0 from here is real.
 */
async function readCompanyBalance(accountId: string): Promise<number | null> {
  try {
    return (await walletService.getCorporateBalance(accountId)).available;
  } catch (err) {
    console.warn('Failed to load company balance:', err);
    return null;
  }
}

export default function CorporatePage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  const serviceLabel = (svc: string) => {
    const label = SERVICE_LABELS[svc];
    return label ? t(label.labelKey, { defaultValue: label.defaultLabel }) : svc;
  };
  const { confirm, dialog } = useConfirmDialog();
  // The account signed in now, followed when the session changes (TG-273).
  // The page itself stays on the first account it loaded (a draft typed for it
  // is refused after a session change, never sent); a request result is shown
  // and confirmed only while its owner is the live session.
  const { userId: sessionUserId, loading: sessionLoading } = useSessionUserId();
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    if (!userId && sessionUserId) setUserId(sessionUserId);
  }, [userId, sessionUserId]);
  const authLoading = sessionLoading || (!userId && !!sessionUserId);
  // Everything the page read was read for userId. It is shown only while that
  // account is the live session: after a sign out or another account signs
  // in, the previous account's companies, request and confirmation are never
  // shown, and they come back if it signs in again (TG-273 B1).
  const pageLive = !!userId && userId === sessionUserId;
  // What the page showed while its account was live. After the session
  // changes only a request form stays (its draft keeps its owner and the
  // service refuses to send it); everything read for the account is hidden.
  const lastLiveBranch = useRef<RequestBranch>('loading');
  // Each read keeps the account it was read for, so a late answer of a
  // previous account is never shown as the current one's.
  const [accountsRead, setAccountsRead] = useState<{ ownerId: string; list: AccountWithMeta[] } | null>(null);
  const accounts = pageLive && accountsRead?.ownerId === sessionUserId ? accountsRead.list : NO_ACCOUNTS;
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  const setAccounts = useCallback((update: (prev: AccountWithMeta[]) => AccountWithMeta[]) => {
    setAccountsRead((prev) => (prev ? { ...prev, list: update(prev.list) } : prev));
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Policy editor state per account
  const [editingId, setEditingId] = useState<string | null>(null);
  const [policyForm, setPolicyForm] = useState({
    monthly_budget_trc: 0,
    per_ride_cap_trc: 0,
    allowed_service_types: [] as string[],
    allowed_hours_start: '',
    allowed_hours_end: '',
  });
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  // Separate from saveSuccess: the NETOPIA return handler used to reuse the
  // policy-editor success state, so a completed recharge showed the banner
  // "Políticas guardadas correctamente".
  const [rechargeSuccess, setRechargeSuccess] = useState<string | null>(null);

  // Recharge state
  const [rechargeAccountId, setRechargeAccountId] = useState<string | null>(null);
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [recharging, setRecharging] = useState(false);
  // An amount of null: the read failed, and the page says so with a retry instead of 0.
  // undefined: being read. The list can show a company before its balance
  // arrives (an approval found while the page is open, TG-273).
  const [corporateBalances, setCorporateBalances] = useState<Record<string, CompanyBalance | undefined>>({});
  // Balance reads per company: how many started, the newest one that decided what is shown and
  // the newest one that failed.
  const balanceReadsRef = useRef<Record<string, { started: number; shown: number; failed: number }>>({});

  // Billing summary + recent rides (parity with the client "Facturación" card)
  const [billingAccountId, setBillingAccountId] = useState<string | null>(null);
  // Per company, like the balances: a value of null when the read failed, undefined while it is
  // read, `lastKnown` when the newest read failed and these figures are from before it (TG-459).
  const [companyMonths, setCompanyMonths] = useState<Record<string, { value: CompanyMonth | null; lastKnown: boolean; retrying?: boolean } | undefined>>({});
  const monthReadsRef = useRef<Record<string, { started: number; shown: number; failed: number }>>({});

  // Opening the section again and "Reintentar" read while another read may be on
  // its way: an answer never replaces the one of a read that started later, and a
  // failure never takes away what was read before, but the section says so.
  const readMonth = async (accountId: string) => {
    const reads = (monthReadsRef.current[accountId] ??= { started: 0, shown: 0, failed: 0 });
    const mine = ++reads.started;
    const of = monthNow();
    let value: CompanyMonth | null = null;
    try {
      const [summary, rides] = await Promise.all([
        corporateService.getBillingSummary(accountId),
        corporateService.getCorporateRides(accountId, 0, 10),
      ]);
      // The month ended while it was read: these are not its figures.
      if (of === monthNow()) value = { of, summary, rides };
    } catch (err) {
      console.warn('Failed to load company billing:', err);
    }
    if (!value) reads.failed = Math.max(reads.failed, mine);
    if (mine < reads.shown) return;
    if (value) {
      reads.shown = mine;
      setCompanyMonths((prev) => ({ ...prev, [accountId]: { value, lastKnown: mine < reads.failed } }));
    } else if (mine === reads.started) {
      setCompanyMonths((prev) => {
        const before = prev[accountId]?.value;
        const kept = before && before.of === monthNow() ? before : null;
        return { ...prev, [accountId]: { value: kept, lastKnown: kept !== null } };
      });
    }
  };

  const handleToggleBilling = (accountId: string) => {
    if (billingAccountId === accountId) { setBillingAccountId(null); return; }
    setBillingAccountId(accountId);
    retryMonth(accountId);
  };
  const retryMonth = (accountId: string) => {
    // A failed read says "loading" again. A month already read stays while it is read again, and keeps
    // saying that it is the last one known until a read answers.
    setCompanyMonths((prev) => ({ ...prev, [accountId]: prev[accountId]?.value ? { ...prev[accountId], retrying: true } : undefined }));
    void readMonth(accountId);
  };
  // The month ended with the section open: the new one is read.
  const openMonth = billingAccountId ? companyMonths[billingAccountId]?.value : null;
  const endedMonth = openMonth && openMonth.of !== monthNow() ? billingAccountId : null;
  useEffect(() => {
    if (endedMonth) retryMonth(endedMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each month that ended
  }, [endedMonth]);

  // Employee reports state
  const [reportsAccountId, setReportsAccountId] = useState<string | null>(null);
  const [reportMonth, setReportMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [employeeReports, setEmployeeReports] = useState<EmployeeReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);

  // Invoice state
  const [invoiceMonth, setInvoiceMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [generatingInvoice, setGeneratingInvoice] = useState(false);

  // Onboarding (non-members): most recent request (pending/rejected/none).
  const [requestRead, setRequestRead] = useState<{ ownerId: string; row: CorporateAccount | null; failed: boolean } | null>(null);
  const requestOwn = pageLive && requestRead?.ownerId === sessionUserId ? requestRead : null;
  const requestStatus = requestOwn?.row ?? null;
  const requestReadFailed = requestOwn?.failed ?? false;
  const [requestLoading, setRequestLoading] = useState(true);
  const [requestVersion, setRequestVersion] = useState(0);
  // A request the form sent or recovered (TG-273). Shown here until the status
  // read shows that same account, and its stored pointer is dropped only then:
  // a failed status read never turns it back into an empty form.
  const [confirmed, setConfirmed] = useState<CorporateRequestOutcome | null>(null);
  const onRequestSubmitted = useCallback((outcome: CorporateRequestOutcome) => {
    setConfirmed(outcome);
    setRequestVersion((v) => v + 1);
  }, []);

  // Employee management state (admin)
  const [employeesAccountId, setEmployeesAccountId] = useState<string | null>(null);
  const [employees, setEmployees] = useState<CorporateEmployeeWithUser[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [showAddEmployee, setShowAddEmployee] = useState(false);
  const [newEmpPhone, setNewEmpPhone] = useState('');
  const [newEmpRole, setNewEmpRole] = useState<CorporateEmployeeRole>('employee');
  const [addingEmployee, setAddingEmployee] = useState(false);


  // Every read of a company balance goes through here, because they overlap: the
  // list is read again when an approval arrives, "Reintentar", a credited
  // payment. An answer never replaces the one of a read that started later.
  // A failure keeps the balance on screen as the last one known, and so does the answer of a read
  // from before that failure.
  const readBalance = useCallback(async (accountId: string) => {
    const reads = (balanceReadsRef.current[accountId] ??= { started: 0, shown: 0, failed: 0 });
    const mine = ++reads.started;
    const amount = await readCompanyBalance(accountId);
    if (amount === null) reads.failed = Math.max(reads.failed, mine);
    if (mine <= reads.shown) return;
    if (amount !== null) {
      reads.shown = mine;
      setCorporateBalances((prev) => ({ ...prev, [accountId]: { amount, lastKnown: mine < reads.failed } }));
    } else if (mine === reads.started) {
      setCorporateBalances((prev) => {
        const kept = prev[accountId]?.amount ?? null;
        return { ...prev, [accountId]: { amount: kept, lastKnown: kept !== null } };
      });
    }
  }, []);

  // A payment came in: what was read before it goes, also what is still on its way.
  const readCredited = useCallback(async (accountIds: string[]) => {
    for (const id of accountIds) {
      const reads = (balanceReadsRef.current[id] ??= { started: 0, shown: 0, failed: 0 });
      reads.shown = reads.started;
    }
    setCorporateBalances((prev) => ({ ...prev, ...Object.fromEntries(accountIds.map((id) => [id, undefined])) }));
    await Promise.all(accountIds.map((id) => readBalance(id)));
  }, [readBalance]);

  const loadAccounts = useCallback(async (uid: string) => {
    try {
      const data = await corporateService.getMyAccounts(uid);
      const withRoles = await Promise.all(
        data.map(async (acc) => {
          const role = await corporateService.getEmployeeRole(acc.id, uid);
          return { ...acc, role };
        }),
      );
      setAccountsRead({ ownerId: uid, list: withRoles });
      // The balances arrive on their own: a slow one does not hide the companies.
      withRoles.filter((a) => a.role === 'admin').forEach((acc) => { void readBalance(acc.id); });
    } catch {
      setError(t('corporate_load_error', { defaultValue: 'No se pudieron cargar las cuentas corporativas' }));
    } finally {
      setLoading(false);
    }
  }, [t, readBalance]);

  useEffect(() => {
    if (!userId) return;
    loadAccounts(userId);
  }, [userId, loadAccounts]);

  // "Reintentar" under a company balance that could not be read, or is the last one known: that one
  // stays, and says so, until a read answers.
  const retryBalance = (accountId: string) => {
    setCorporateBalances((prev) => ({ ...prev, [accountId]: prev[accountId]?.amount == null ? undefined : prev[accountId] }));
    void readBalance(accountId);
  };

  // Most recent corporate request — drives the empty-state UI (form / "in
  // review" / "rejected — resubmit"), parity con el client.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setRequestLoading(true);
    corporateService.getRequestStatus(userId)
      .then((data) => { if (!cancelled) setRequestRead({ ownerId: userId, row: data, failed: false }); })
      .catch(() => { if (!cancelled) setRequestRead({ ownerId: userId, row: null, failed: true }); })
      .finally(() => { if (!cancelled) setRequestLoading(false); });
    return () => { cancelled = true; };
  }, [userId, requestVersion]);

  // TG-273. The confirmation is the signed-in account's only: a previous
  // account's confirmation is never shown to, or confirmed by, the next one.
  const ownConfirmed = pageLive && confirmed && confirmed.ownerId === sessionUserId ? confirmed : null;
  // The server's current version of that request, when the status read has it.
  const confirmedStatus = ownConfirmed && requestStatus?.id === ownConfirmed.accountId ? requestStatus : null;
  // An approved request shows as its account in the list. Until the list has
  // it, the confirmation stays (with the approved status) and the pointer
  // stays: an approved request is never offered as a new empty form.
  const confirmedInList = !!ownConfirmed && accounts.some((a) => a.id === ownConfirmed.accountId);
  const confirmedPresented = !!ownConfirmed
    && (confirmedInList || (!!confirmedStatus && confirmedStatus.status !== 'approved'));
  useEffect(() => {
    if (sessionUserId && ownConfirmed && confirmedPresented) {
      void corporateRequests.confirm(sessionUserId, ownConfirmed);
    }
  }, [sessionUserId, ownConfirmed, confirmedPresented]);
  // Approved but not in the list yet: read the list again.
  const approvedNotListed = requestStatus?.status === 'approved' && !accounts.some((a) => a.id === requestStatus.id);
  useEffect(() => {
    if (userId && approvedNotListed) void loadAccounts(userId);
  }, [userId, approvedNotListed, requestStatus, loadAccounts]);
  const refreshRequest = () => {
    setRequestVersion((v) => v + 1);
    if (userId) void loadAccounts(userId);
  };

  // ─── Employee management (admin) ───
  const loadEmployees = useCallback(async (accountId: string) => {
    setLoadingEmployees(true);
    try {
      setEmployees(await corporateService.getEmployees(accountId));
    } catch {
      setEmployees([]);
    } finally {
      setLoadingEmployees(false);
    }
  }, []);

  const toggleEmployees = (accountId: string) => {
    if (employeesAccountId === accountId) {
      setEmployeesAccountId(null);
      setEmployees([]);
      setShowAddEmployee(false);
    } else {
      setEmployeesAccountId(accountId);
      setShowAddEmployee(false);
      loadEmployees(accountId);
    }
  };

  const handleAddEmployee = async (accountId: string) => {
    if (!userId || !newEmpPhone.trim()) return;
    setAddingEmployee(true);
    setError(null);
    try {
      await corporateService.addEmployee(accountId, newEmpPhone.trim(), newEmpRole, userId);
      setNewEmpPhone('');
      setNewEmpRole('employee');
      setShowAddEmployee(false);
      await loadEmployees(accountId);
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg === 'USER_NOT_FOUND'
        ? t('corporate_employee_not_found', { defaultValue: 'No se encontró un usuario con ese teléfono' })
        : msg === 'EMPLOYEE_ALREADY_EXISTS'
          ? t('corporate_employee_exists', { defaultValue: 'Ese usuario ya es empleado de esta cuenta' })
          : msg);
    } finally {
      setAddingEmployee(false);
    }
  };

  const handleRemoveEmployee = async (accountId: string, empUserId: string) => {
    // A dialog on the page, not the browser's confirm() (TG-135).
    const ok = await confirm({
      title: t('corporate_remove_employee_confirm', { defaultValue: '¿Quitar a este empleado?' }),
      confirmLabel: t('common:delete', { defaultValue: 'Eliminar' }),
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    try {
      await corporateService.removeEmployee(accountId, empUserId);
      await loadEmployees(accountId);
    } catch (err) {
      setError(err instanceof AppError ? err.message : t('corporate_employee_remove_error', { defaultValue: 'No se pudo quitar al empleado' }));
    }
  };

  const startEditing = (acc: AccountWithMeta) => {
    setEditingId(acc.id);
    setPolicyForm({
      monthly_budget_trc: acc.monthly_budget_trc,
      per_ride_cap_trc: acc.per_ride_cap_trc,
      allowed_service_types: corporateAllowedKinds(acc.allowed_service_types),
      allowed_hours_start: acc.allowed_hours_start ?? '',
      allowed_hours_end: acc.allowed_hours_end ?? '',
    });
    setSaveSuccess(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setSaveSuccess(null);
  };

  const toggleServiceType = (svc: string) => {
    setPolicyForm((prev) => ({
      ...prev,
      allowed_service_types: prev.allowed_service_types.includes(svc)
        ? prev.allowed_service_types.filter((s) => s !== svc)
        : [...prev.allowed_service_types, svc],
    }));
  };

  const savePolicies = async (accountId: string) => {
    setSaving(true);
    setSaveSuccess(null);
    try {
      await corporateService.updateAccount(accountId, {
        monthly_budget_trc: policyForm.monthly_budget_trc,
        per_ride_cap_trc: policyForm.per_ride_cap_trc,
        allowed_service_types: policyForm.allowed_service_types,
        allowed_hours_start: policyForm.allowed_hours_start || null,
        allowed_hours_end: policyForm.allowed_hours_end || null,
      });
      // Update local state
      setAccounts((prev) =>
        prev.map((a) =>
          a.id === accountId
            ? {
                ...a,
                monthly_budget_trc: policyForm.monthly_budget_trc,
                per_ride_cap_trc: policyForm.per_ride_cap_trc,
                allowed_service_types: policyForm.allowed_service_types,
                allowed_hours_start: policyForm.allowed_hours_start || null,
                allowed_hours_end: policyForm.allowed_hours_end || null,
              }
            : a,
        ),
      );
      setSaveSuccess(accountId);
      setEditingId(null);
    } catch (err) {
      // updateAccount says why when it can (a limit that did not save, not an admin).
      setError(err instanceof AppError ? err.message : t('corporate_save_error', { defaultValue: 'Error al guardar las políticas' }));
    } finally {
      setSaving(false);
    }
  };

  // PR-CORP-2: real NETOPIA recharge for corporate wallet.
  // Web pattern (mirrors apps/web/src/app/wallet/page.tsx):
  // 1. createRechargeIntent with corporateAccountId
  // 2. window.location.href = redirectUrl (NETOPIA hosted page)
  // 3. NETOPIA redirects back to /profile/corporate?intent=<id>
  // 4. useEffect below polls status + refreshes balance.
  const handleRecharge = async (accountId: string) => {
    if (!userId) return;
    const amountUsd = parseFloat(rechargeAmount.trim());
    if (!Number.isFinite(amountUsd) || amountUsd < 100 || amountUsd > 10000) {
      setError(t('corporate_recharge_invalid_range', { defaultValue: 'Monto inválido (rango: $100–$10,000 USD)' }));
      return;
    }
    setError(null);
    setRecharging(true);
    try {
      const returnUrl = typeof window !== 'undefined'
        ? `${window.location.origin}/profile/corporate`
        : 'https://tricigo.com/profile/corporate';
      const result = await paymentService.createRechargeIntent({
        provider: 'netopia',
        userId,
        amountUsd,
        corporateAccountId: accountId,
        returnUrl,
      });
      if (!result.redirectUrl) {
        throw new Error(t('corporate_recharge_no_url', { defaultValue: 'El procesador no devolvió URL de pago' }));
      }
      // Hand off to NETOPIA hosted page. After settlement, NETOPIA
      // redirects back to /profile/corporate?intent=<id> and the
      // useEffect below polls + refreshes balance.
      window.location.href = result.redirectUrl;
    } catch (err) {
      setError(getErrorMessage(err));
      setRecharging(false);
    }
  };

  // Back from the provider with ?intent=<id>: the same result, and the same wait
  // after a decline, as the other recharge pages (TG-133).
  const searchParams = useSearchParams();
  const returnIntentId = (userId && searchParams?.get('intent')) || '';
  const recharge = useRechargeResult(returnIntentId);
  const returnResult = recharge.result;
  useEffect(() => {
    if (!returnIntentId) return;
    let cancelled = false;
    if (returnResult === 'credited') {
      setError(null);
      (async () => {
        const accountId = (await paymentService.getPaymentIntent(returnIntentId))?.corporate_account_id;
        if (!accountId) return;
        // The companies of one creator share a wallet: this payment changed the balance of all.
        const list = accountsRef.current;
        const owner = list.find((a) => a.id === accountId)?.created_by;
        const sharing = list.filter((a) => a.role === 'admin' && owner && a.created_by === owner).map((a) => a.id);
        await readCredited(sharing.includes(accountId) ? sharing : [accountId, ...sharing]);
        if (cancelled) return;
        setRechargeSuccess(accountId);
        setRechargeAmount('');
      })().catch(() => { /* the balance shows on the next load */ });
    } else if (returnResult === 'canceled' || returnResult === 'declined' || returnResult === 'closed' || returnResult === 'refunded') {
      setError(t(`recharge.${returnResult}`));
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t is not a reason to ask again
  }, [returnIntentId, returnResult]);

  const loadReports = async (accountId: string, monthStr: string) => {
    setLoadingReports(true);
    try {
      const [y, m] = monthStr.split('-').map(Number);
      const data = await corporateService.getEmployeeReport(accountId, y, m);
      setEmployeeReports(data);
    } catch {
      setEmployeeReports([]);
    } finally {
      setLoadingReports(false);
    }
  };

  const handleDownloadInvoice = async (accountId: string) => {
    setGeneratingInvoice(true);
    try {
      const [y, m] = invoiceMonth.split('-').map(Number);
      const data = await invoiceService.generateMonthlyInvoice(accountId, y, m);

      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF();

      // Header
      doc.setFontSize(18);
      doc.text('TriciGo', 14, 20);
      doc.setFontSize(10);
      doc.text('Factura Corporativa', 14, 27);

      // Company info
      doc.setFontSize(11);
      doc.text(data.account_name, 14, 40);
      if (data.tax_id) doc.text(`NIT: ${data.tax_id}`, 14, 46);
      doc.text(`Contacto: ${formatPhoneForDisplay(data.contact_phone)}`, 14, data.tax_id ? 52 : 46);

      // Period
      doc.setFontSize(12);
      doc.text(`Período: ${data.period}`, 130, 40);
      doc.setFontSize(9);
      doc.text(`Generada: ${new Date(data.generated_at).toLocaleDateString('es-CU', { timeZone: cubaTimeZone(data.generated_at) })}`, 130, 46);

      // Table header
      const startY = 62;
      doc.setFillColor(240, 240, 240);
      doc.rect(14, startY, 182, 8, 'F');
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('Fecha', 16, startY + 5.5);
      doc.text('Empleado', 50, startY + 5.5);
      doc.text('Teléfono', 110, startY + 5.5);
      doc.text('Monto TriciCoin', 160, startY + 5.5);

      // Table rows
      doc.setFont('helvetica', 'normal');
      let rowY = startY + 14;
      for (const item of data.items) {
        if (rowY > 270) {
          doc.addPage();
          rowY = 20;
        }
        doc.text(new Date(item.date).toLocaleDateString('es-CU', { day: '2-digit', month: 'short', timeZone: cubaTimeZone(item.date) }), 16, rowY);
        doc.text(item.employee_name.substring(0, 30), 50, rowY);
        doc.text(formatPhoneForDisplay(item.employee_phone), 110, rowY);
        doc.text(Math.round(item.fare_trc).toLocaleString('es-CU'), 160, rowY);
        rowY += 7;
      }

      // Totals
      rowY += 5;
      doc.setDrawColor(200, 200, 200);
      doc.line(14, rowY, 196, rowY);
      rowY += 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(`Total viajes: ${data.total_rides}`, 14, rowY);
      doc.text(`Total: ${Math.round(data.total_trc).toLocaleString('es-CU')} TriciCoin`, 130, rowY);
      if (data.budget_trc > 0) {
        rowY += 7;
        doc.setFont('helvetica', 'normal');
        doc.text(`Presupuesto mensual: ${Math.round(data.budget_trc).toLocaleString('es-CU')} TriciCoin`, 14, rowY);
      }

      doc.save(`factura-${data.account_name.replace(/\s/g, '_')}-${data.period.replace(/\s/g, '_')}.pdf`);
    } catch {
      setError(t('corporate_invoice_error', { defaultValue: 'Error al generar la factura' }));
    } finally {
      setGeneratingInvoice(false);
    }
  };

  const toggleReports = (accountId: string) => {
    if (reportsAccountId === accountId) {
      setReportsAccountId(null);
    } else {
      setReportsAccountId(accountId);
      loadReports(accountId, reportMonth);
    }
  };

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    redirectToLogin(router);
    return null;
  }

  const liveBranch: RequestBranch = loading
    ? 'loading'
    : accounts.length > 0
      ? 'list'
      : requestLoading
        ? 'loading'
        : ownConfirmed && !confirmedPresented
          ? 'confirmed'
          : requestStatus?.status === 'approved'
            ? 'approved'
            : requestStatus?.status === 'pending'
              ? 'pending'
              : requestStatus?.status === 'rejected'
                ? 'rejected'
                : 'form';
  if (pageLive) lastLiveBranch.current = liveBranch;
  const kept = lastLiveBranch.current;
  const branch: RequestBranch = pageLive ? liveBranch : kept === 'form' || kept === 'rejected' ? kept : 'hidden';

  const statusColor = (status: string) => {
    if (status === 'approved') return { bg: '#f0fdf4', color: '#16a34a', border: '#bbf7d0' };
    if (status === 'suspended') return { bg: '#fef2f2', color: '#dc2626', border: '#fecaca' };
    return { bg: '#fffbeb', color: '#d97706', border: '#fde68a' };
  };

  const inputStyle = {
    width: '100%',
    padding: '0.6rem 0.75rem',
    border: '1px solid var(--border-light)',
    borderRadius: '0.5rem',
    fontSize: '0.9rem',
    background: 'var(--bg-card)',
    color: 'var(--text-primary)',
    boxSizing: 'border-box' as const,
  };

  const labelStyle = {
    display: 'block',
    fontSize: '0.8rem',
    fontWeight: 600 as const,
    color: 'var(--text-tertiary)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    marginBottom: '0.35rem',
  };

  return (
    <main style={{ maxWidth: 600, margin: '0 auto', padding: '2rem 1rem', minHeight: '100vh' }}>
      {dialog}
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('back_to_profile', { defaultValue: 'Volver al perfil' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('corporate_title', { defaultValue: 'Cuentas corporativas' })}</h1>
      </div>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0.75rem', padding: '1rem', marginBottom: '1.5rem' }}>
          <p style={{ color: '#c53030', margin: 0, fontSize: '0.9rem' }}>{error}</p>
        </div>
      )}

      {/* No new link while the last payment can still be charged (TG-133). */}
      {(recharge.pending || recharge.unprocessed) && (
        <div role="status" style={{ border: '1px solid var(--border)', borderRadius: '0.75rem', padding: '1rem', marginBottom: '1.5rem' }}>
          <p style={{ margin: '0 0 0.75rem', fontSize: '0.9rem' }}>
            {t(recharge.unprocessed ? 'recharge_check.not_started' : `recharge.${returnResult}`)}
          </p>
          {recharge.pending && <RechargePending intentId={returnIntentId} recharge={recharge} />}
        </div>
      )}

      {!pageLive && (
        <div role="status" style={{ border: '1px solid var(--border)', borderRadius: '0.75rem', padding: '1rem', marginBottom: '1.5rem' }}>
          <p style={{ margin: 0, fontSize: '0.9rem' }}>{t('corporate_request.page_session_changed')}</p>
        </div>
      )}

      {branch === 'hidden' ? null : branch === 'loading' && loading ? (
        <WebSkeletonList count={2} />
      ) : branch !== 'list' ? (
        branch === 'loading' ? (
          <WebSkeletonList count={1} />
        ) : branch === 'confirmed' && ownConfirmed ? (
          <ConfirmedRequest
            outcome={confirmedStatus ? { ...ownConfirmed, status: confirmedStatus.status, name: confirmedStatus.name ?? ownConfirmed.name } : ownConfirmed}
            statusUnavailable={requestReadFailed || !confirmedStatus}
            onRefresh={refreshRequest}
          />
        ) : branch === 'approved' && requestOwn && requestStatus ? (
          /* Approved, the account is not in the list yet: never a new form. */
          <ConfirmedRequest
            outcome={{ ownerId: requestOwn!.ownerId, requestId: '', accountId: requestStatus.id, status: 'approved', name: requestStatus.name ?? null, kind: 'accepted' }}
            statusUnavailable={false}
            onRefresh={refreshRequest}
          />
        ) : branch === 'pending' && requestStatus ? (
          /* In review */
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-light)', borderRadius: '1rem', padding: '1.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
              <span aria-hidden="true" style={{ fontSize: '1.25rem' }}>⏳</span>
              <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                {t('corporate_request_pending_title', { defaultValue: 'Solicitud en revisión' })}
              </h2>
            </div>
            <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
              {t('corporate_request_pending_desc', { defaultValue: 'Recibimos tu solicitud para' })}{' '}
              <strong>{requestStatus.name}</strong>. {t('corporate_request_pending_eta', { defaultValue: 'Nuestro equipo la está revisando y te contactaremos en 1–2 días hábiles.' })}
            </p>
            <div style={{ borderTop: '1px solid var(--border-light)', paddingTop: '0.75rem' }}>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)', margin: 0, fontWeight: 600 }}>{t('corporate_request_contact', { defaultValue: 'Contacto registrado' })}</p>
              <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem', color: 'var(--text-primary)' }}>{formatPhoneForDisplay(requestStatus.contact_phone)}</p>
              {requestStatus.contact_email && (
                <p style={{ margin: '0.1rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{requestStatus.contact_email}</p>
              )}
            </div>
          </div>
        ) : branch === 'rejected' ? (
          /* Rejected — allow resubmit */
          <>
            {requestStatus && <div style={{ background: 'rgba(239,68,68,0.10)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '1rem', padding: '1.25rem', marginBottom: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.4rem' }}>
                <span aria-hidden="true" style={{ fontSize: '1.2rem' }}>⚠️</span>
                <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#dc2626' }}>
                  {t('corporate_request_rejected_title', { defaultValue: 'Solicitud rechazada' })}
                </h2>
              </div>
              {requestStatus.suspended_reason && (
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0 }}>
                  {t('corporate_request_reason', { defaultValue: 'Motivo' })}: {(() => {
                    try {
                      const parsed = JSON.parse(requestStatus.suspended_reason);
                      return parsed?.reason ?? requestStatus.suspended_reason;
                    } catch { return requestStatus.suspended_reason; }
                  })()}
                </p>
              )}
              <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0' }}>
                {t('corporate_request_resubmit', { defaultValue: 'Puedes corregir los datos y volver a enviar la solicitud.' })}
              </p>
            </div>}
            <CorporateRequestForm userId={userId} onSubmitted={onRequestSubmitted} shownAccountId={requestRead?.row?.id ?? null} />
          </>
        ) : (
          /* No request yet — show the form */
          <CorporateRequestForm userId={userId} onSubmitted={onRequestSubmitted} />
        )
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {accounts.map((acc) => {
            const sc = statusColor(acc.status);
            const budgetRemaining = acc.monthly_budget_trc - acc.current_month_spent;
            const budgetPercent = acc.monthly_budget_trc > 0
              ? Math.max(0, Math.min(100, (budgetRemaining / acc.monthly_budget_trc) * 100))
              : 0;
            const isAdmin = acc.role === 'admin';
            const companyBalance = corporateBalances[acc.id];
            const monthRead = companyMonths[acc.id];
            const month = monthRead?.value && monthRead.value.of !== monthNow() ? undefined : monthRead && monthRead.value;
            // The focus moves to the section: this button goes away while it reads.
            const monthRetry = (
              <button
                type="button"
                aria-label={`${t('corporate_billing_retry')}: ${acc.name}`}
                onClick={(e) => {
                  e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus();
                  retryMonth(acc.id);
                }}
                style={{ background: 'none', border: 'none', padding: '0.35rem 0', color: 'var(--primary-text)', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                {t('corporate_balance_retry')}
              </button>
            );
            const balanceRetry = (
              <button
                type="button"
                aria-label={`${t('corporate_balance_retry')}: ${acc.name}`}
                onClick={(e) => {
                  e.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus();
                  retryBalance(acc.id);
                }}
                style={{ background: 'none', border: 'none', padding: '0.35rem 0', color: 'var(--primary-text)', fontWeight: 600, fontSize: '0.85rem', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                {t('corporate_balance_retry')}
              </button>
            );
            const isEditing = editingId === acc.id;
            const justSaved = saveSuccess === acc.id;
            const justRecharged = rechargeSuccess === acc.id;

            return (
              <div key={acc.id} style={{
                background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', padding: '1.5rem',
              }}>
                {/* Name & Status */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                  <h2 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)' }}>{acc.name}</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    {isAdmin && (
                      <span style={{
                        fontSize: '0.7rem', fontWeight: 600, padding: '0.15rem 0.5rem', borderRadius: '999px',
                        background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe',
                      }}>Admin</span>
                    )}
                    <span style={{
                      fontSize: '0.75rem', fontWeight: 600, padding: '0.2rem 0.6rem', borderRadius: '999px',
                      background: sc.bg, color: sc.color, border: `1px solid ${sc.border}`,
                    }}>
                      {acc.status === 'approved' ? t('status_active', { defaultValue: 'Activa' })
                        : acc.status === 'suspended' ? t('status_suspended', { defaultValue: 'Suspendida' })
                        : acc.status === 'rejected' ? t('status_rejected', { defaultValue: 'Rechazada' })
                        : t('status_pending', { defaultValue: 'En revisión' })}
                    </span>
                  </div>
                </div>

                {/* Contact */}
                <div style={{ marginBottom: '0.75rem' }}>
                  <p style={labelStyle}>{t('corporate_contact', { defaultValue: 'Contacto' })}</p>
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem', color: 'var(--text-primary)' }}>{formatPhoneForDisplay(acc.contact_phone)}</p>
                  {acc.contact_email && (
                    <p style={{ margin: '0.15rem 0 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{acc.contact_email}</p>
                  )}
                </div>

                {/* Budget bar (read-only view) */}
                {acc.monthly_budget_trc > 0 && !isEditing && (
                  <div style={{ marginBottom: '0.75rem' }}>
                    <p style={labelStyle}>{t('corporate_budget', { defaultValue: 'Presupuesto' })}</p>
                    <div style={{ display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', marginTop: '0.4rem', background: 'var(--border-light)' }}>
                      <div style={{ width: `${budgetPercent}%`, background: budgetPercent < 20 ? '#dc2626' : 'var(--primary)', borderRadius: 3 }} />
                    </div>
                    <p style={{ margin: '0.3rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {Math.round(budgetRemaining).toLocaleString('es-CU')} / {Math.round(acc.monthly_budget_trc).toLocaleString('es-CU')} {t('corporate_remaining', { defaultValue: 'TriciCoin restante' })}
                    </p>
                  </div>
                )}

                {/* Corporate balance & recharge (admin only) */}
                {isAdmin && (
                  <div style={{ marginBottom: '0.75rem' }}>
                    <p style={labelStyle}>{t('corporate_balance', { defaultValue: 'Saldo corporativo' })}</p>
                    {/* The focus moves here with "Reintentar": its button goes away. */}
                    <div tabIndex={-1} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.25rem 0.75rem', outline: 'none' }}>
                      {companyBalance === undefined ? (
                        <p role="status" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                          {t('wallet.loading_balance')}
                        </p>
                      ) : companyBalance.amount === null ? (
                        <>
                          {/* On a line of its own, so the two buttons below are level. */}
                          <p role="alert" style={{ flexBasis: '100%', margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                            {t('corporate_balance_load_error')}
                          </p>
                          {balanceRetry}
                        </>
                      ) : (
                        <p style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {formatTRC(companyBalance.amount)}
                        </p>
                      )}
                      <button
                        onClick={() => setRechargeAccountId(rechargeAccountId === acc.id ? null : acc.id)}
                        style={{
                          padding: '0.35rem 0.75rem', background: 'var(--success-button-bg)', color: '#fff',
                          border: 'none', borderRadius: '0.4rem', fontSize: '0.78rem',
                          fontWeight: 600, cursor: 'pointer',
                        }}
                      >
                        {t('corporate_recharge_btn', { defaultValue: 'Recargar' })}
                      </button>
                      {companyBalance?.lastKnown && (
                        <>
                          <p role="status" style={{ flexBasis: '100%', margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            {t('rider:home.balance_last_known')}
                          </p>
                          {balanceRetry}
                        </>
                      )}
                    </div>
                    {rechargeAccountId === acc.id && (
                      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', alignItems: 'center' }}>
                        <input
                          type="number"
                          min={100}
                          max={10000}
                          step={1}
                          placeholder={t('corporate_recharge_amount_usd', { defaultValue: 'Monto USD ($100–$10,000)' })}
                          value={rechargeAmount}
                          onChange={(e) => setRechargeAmount(e.target.value)}
                          style={{ ...inputStyle, flex: 1 }}
                        />
                        <button
                          onClick={() => handleRecharge(acc.id)}
                          disabled={recharging || !rechargeAmount || recharge.pending}
                          style={{
                            padding: '0.6rem 1rem', background: 'var(--primary)', color: 'var(--on-primary)',
                            border: 'none', borderRadius: '0.5rem', fontSize: '0.85rem',
                            fontWeight: 600, cursor: recharging ? 'not-allowed' : 'pointer',
                            opacity: recharging ? 0.7 : 1, whiteSpace: 'nowrap',
                          }}
                        >
                          {recharging
                            ? t('corporate_generating', { defaultValue: 'Generando...' })
                            : t('corporate_generate_link', { defaultValue: 'Generar enlace' })}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Facturación: billing summary + recent rides (parity with the
                    client "Facturación" card — getBillingSummary + getCorporateRides). */}
                {isAdmin && (
                  <div style={{ marginBottom: '0.75rem' }}>
                    <button
                      onClick={() => handleToggleBilling(acc.id)}
                      style={{
                        padding: '0.35rem 0.75rem', background: 'transparent', color: 'var(--primary-text)',
                        border: '1px solid var(--primary)', borderRadius: '0.4rem', fontSize: '0.78rem',
                        fontWeight: 600, cursor: 'pointer',
                      }}
                    >
                      {billingAccountId === acc.id
                        ? t('corporate_billing_hide', { defaultValue: 'Ocultar facturación' })
                        : t('corporate_billing_show', { defaultValue: 'Ver facturación' })}
                    </button>
                    {billingAccountId === acc.id && (
                      // The focus moves here with "Reintentar": its button goes away.
                      <div tabIndex={-1} style={{ marginTop: '0.6rem', outline: 'none' }}>
                        {month === undefined ? (
                          <p role="status" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            {t('corporate_billing_loading', { defaultValue: 'Cargando facturación...' })}
                          </p>
                        ) : month === null ? (
                          <>
                            <p role="alert" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                              {t('corporate_billing_load_error')}
                            </p>
                            {monthRetry}
                          </>
                        ) : (
                          <>
                            {monthRead?.lastKnown && (
                              <>
                                <p role="status" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                  {t('corporate_billing_last_known')}
                                </p>
                                {!monthRead.retrying && monthRetry}
                              </>
                            )}
                            <div style={{ background: 'var(--bg-page)', border: '1px solid var(--border-light)', borderRadius: '0.6rem', padding: '0.85rem', marginBottom: '0.6rem' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                <div>
                                  <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{t('corporate_billing_total_rides', { defaultValue: 'Viajes este mes' })}</p>
                                  <p style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>{month.summary.total_rides}</p>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                  <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{t('corporate_billing_total_spent', { defaultValue: 'Total gastado' })}</p>
                                  <p style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--primary-text)' }}>{formatTRC(month.summary.total_spent_trc)}</p>
                                </div>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <div>
                                  <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{t('corporate_billing_budget_remaining', { defaultValue: 'Presupuesto restante' })}</p>
                                  <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                    {month.summary.budget_remaining_trc < 0
                                      ? t('corporate_billing_unlimited', { defaultValue: 'Ilimitado' })
                                      : formatTRC(month.summary.budget_remaining_trc)}
                                  </p>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                  <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{t('corporate_balance', { defaultValue: 'Saldo corporativo' })}</p>
                                  <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                                    {companyBalance === undefined
                                      ? t('wallet.loading_balance')
                                      : companyBalance.amount === null
                                        ? t('corporate_balance_load_error')
                                        : formatTRC(companyBalance.amount)}
                                  </p>
                                </div>
                              </div>
                            </div>
                            {month.rides.length > 0 && (
                              <div>
                                <p style={{ margin: '0 0 0.35rem', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('corporate_billing_recent_rides', { defaultValue: 'Viajes recientes' })}</p>
                                {month.rides.map((ride) => (
                                  <div key={ride.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.4rem 0', borderBottom: '1px solid var(--border-light)' }}>
                                    <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                                      {new Intl.DateTimeFormat('es', { timeZone: cubaTimeZone(ride.created_at), day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ride.created_at))}
                                    </span>
                                    <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)' }}>{formatTRC(ride.fare_trc)}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Policies read-only (when not editing) */}
                {!isEditing && (
                  <>
                    {acc.per_ride_cap_trc > 0 && (
                      <div style={{ marginBottom: '0.75rem' }}>
                        <p style={labelStyle}>{t('corporate_per_ride', { defaultValue: 'Máximo por viaje' })}</p>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem', color: 'var(--text-primary)' }}>{Math.round(acc.per_ride_cap_trc).toLocaleString('es-CU')} TriciCoin</p>
                      </div>
                    )}
                    {acc.allowed_service_types.length > 0 && (
                      <div style={{ marginBottom: '0.75rem' }}>
                        <p style={labelStyle}>{t('corporate_services', { defaultValue: 'Servicios permitidos' })}</p>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.25rem' }}>
                          {corporateAllowedKinds(acc.allowed_service_types).map((svc) => (
                            <span key={svc} style={{
                              fontSize: '0.78rem', padding: '0.2rem 0.5rem', borderRadius: '0.35rem',
                              background: 'var(--border-light)', color: 'var(--text-secondary)',
                            }}>{serviceLabel(svc)}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {acc.allowed_hours_start && acc.allowed_hours_end && (
                      <div style={{ marginBottom: '0.75rem' }}>
                        <p style={labelStyle}>{t('corporate_hours', { defaultValue: 'Horario permitido' })}</p>
                        <p style={{ margin: '0.2rem 0 0', fontSize: '0.9rem', color: 'var(--text-primary)' }}>{acc.allowed_hours_start} - {acc.allowed_hours_end}</p>
                      </div>
                    )}
                  </>
                )}

                {/* Success banners */}
                {justSaved && (
                  <div style={{
                    background: 'rgba(34,197,94,0.10)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: '0.5rem',
                    padding: '0.6rem 1rem', marginBottom: '0.75rem',
                  }}>
                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#16a34a', fontWeight: 500 }}>
                      {t('corporate_saved', { defaultValue: 'Políticas guardadas correctamente' })}
                    </p>
                  </div>
                )}
                {justRecharged && (
                  <div style={{
                    background: 'rgba(34,197,94,0.10)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: '0.5rem',
                    padding: '0.6rem 1rem', marginBottom: '0.75rem',
                  }}>
                    <p style={{ margin: 0, fontSize: '0.85rem', color: '#16a34a', fontWeight: 500 }}>
                      {t('corporate_recharge_success', { defaultValue: 'Recarga acreditada correctamente' })}
                    </p>
                  </div>
                )}

                {/* ─── Policy Editor (admin only) ─── */}
                {isEditing && (
                  <div style={{
                    background: 'var(--bg-light)', borderRadius: '0.75rem', padding: '1.25rem',
                    border: '1px solid var(--border-light)', marginBottom: '1rem',
                  }}>
                    <h3 style={{ margin: '0 0 1rem', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {t('corporate_edit_policies', { defaultValue: 'Editar políticas' })}
                    </h3>

                    {/* Monthly budget */}
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={labelStyle}>{t('corporate_monthly_budget', { defaultValue: 'Presupuesto mensual (TriciCoin)' })}</label>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        value={policyForm.monthly_budget_trc}
                        onChange={(e) => setPolicyForm((p) => ({ ...p, monthly_budget_trc: parseFloat(e.target.value) || 0 }))}
                        style={inputStyle}
                      />
                      <p style={{ margin: '0.25rem 0 0', fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {t('corporate_budget_hint', { defaultValue: '0 = sin límite de presupuesto' })}
                      </p>
                    </div>

                    {/* Per-ride cap */}
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={labelStyle}>{t('corporate_ride_cap', { defaultValue: 'Tope por viaje (TriciCoin)' })}</label>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        value={policyForm.per_ride_cap_trc}
                        onChange={(e) => setPolicyForm((p) => ({ ...p, per_ride_cap_trc: parseFloat(e.target.value) || 0 }))}
                        style={inputStyle}
                      />
                      <p style={{ margin: '0.25rem 0 0', fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {t('corporate_ride_cap_hint', { defaultValue: '0 = sin tope por viaje' })}
                      </p>
                    </div>

                    {/* Allowed service types */}
                    <div style={{ marginBottom: '1rem' }}>
                      <label style={labelStyle}>{t('corporate_allowed_services', { defaultValue: 'Tipos de servicio permitidos' })}</label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem' }}>
                        {CORPORATE_RIDE_KINDS.map((svc) => {
                          const checked = policyForm.allowed_service_types.includes(svc);
                          return (
                            <button
                              key={svc}
                              type="button"
                              onClick={() => toggleServiceType(svc)}
                              style={{
                                padding: '0.35rem 0.7rem',
                                borderRadius: '0.4rem',
                                border: checked ? '1.5px solid var(--primary)' : '1px solid var(--border-light)',
                                background: checked ? 'var(--primary)' : 'var(--bg-card)',
                                color: checked ? 'var(--on-primary)' : 'var(--text-secondary)',
                                fontSize: '0.8rem',
                                fontWeight: 500,
                                cursor: 'pointer',
                              }}
                            >
                              {serviceLabel(svc)}
                            </button>
                          );
                        })}
                      </div>
                      <p style={{ margin: '0.25rem 0 0', fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {t('corporate_services_hint', { defaultValue: 'Ninguno seleccionado = todos permitidos' })}
                      </p>
                    </div>

                    {/* Allowed hours */}
                    <div style={{ marginBottom: '1.25rem' }}>
                      <label style={labelStyle}>{t('corporate_allowed_hours', { defaultValue: 'Horario permitido' })}</label>
                      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                        <input
                          type="time"
                          aria-label={t('corporate_hours_from', { defaultValue: 'Desde' })}
                          value={policyForm.allowed_hours_start}
                          onChange={(e) => setPolicyForm((p) => ({ ...p, allowed_hours_start: e.target.value }))}
                          style={{ ...inputStyle, ...TIME_INPUT_STYLE }}
                        />
                        <span style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem' }}>—</span>
                        <input
                          type="time"
                          aria-label={t('corporate_hours_to', { defaultValue: 'Hasta' })}
                          value={policyForm.allowed_hours_end}
                          onChange={(e) => setPolicyForm((p) => ({ ...p, allowed_hours_end: e.target.value }))}
                          style={{ ...inputStyle, ...TIME_INPUT_STYLE }}
                        />
                      </div>
                      <p style={{ margin: '0.25rem 0 0', fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                        {t('corporate_hours_hint', { defaultValue: 'Vacío = sin restricción horaria' })}
                      </p>
                    </div>

                    {/* Save / Cancel */}
                    <div style={{ display: 'flex', gap: '0.75rem' }}>
                      <button
                        onClick={() => savePolicies(acc.id)}
                        disabled={saving}
                        style={{
                          flex: 1, padding: '0.65rem', background: 'var(--primary)', color: 'var(--on-primary)',
                          border: 'none', borderRadius: '0.5rem', fontSize: '0.9rem', fontWeight: 600,
                          cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1,
                        }}
                      >
                        {saving ? t('corporate_saving', { defaultValue: 'Guardando...' }) : t('corporate_save', { defaultValue: 'Guardar cambios' })}
                      </button>
                      <button
                        onClick={cancelEditing}
                        disabled={saving}
                        style={{
                          padding: '0.65rem 1.25rem', background: 'transparent', color: 'var(--text-secondary)',
                          border: '1px solid var(--border-light)', borderRadius: '0.5rem', fontSize: '0.9rem',
                          fontWeight: 500, cursor: 'pointer',
                        }}
                      >
                        {t('corporate_cancel', { defaultValue: 'Cancelar' })}
                      </button>
                    </div>
                  </div>
                )}

                {/* Edit policies button (admin only, when not editing) */}
                {isAdmin && !isEditing && (
                  <button
                    onClick={() => startEditing(acc)}
                    style={{
                      width: '100%', padding: '0.65rem', marginTop: '0.5rem',
                      background: 'transparent', color: 'var(--primary-text)',
                      border: '1px solid var(--primary)', borderRadius: '0.5rem',
                      fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
                    }}
                  >
                    {t('corporate_edit_policies_btn', { defaultValue: 'Editar políticas' })}
                  </button>
                )}

                {/* Employees — everyone can view; admins add/remove */}
                <div style={{ marginTop: '0.75rem' }}>
                  <button
                    onClick={() => toggleEmployees(acc.id)}
                    style={{
                      width: '100%', padding: '0.65rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      background: 'transparent', border: 'none', borderTop: '1px solid var(--border-light)',
                      cursor: 'pointer', color: 'var(--text-primary)',
                    }}
                  >
                    <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                      {t('corporate_employees_section', { defaultValue: 'Empleados' })}
                    </span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                      style={{ transform: employeesAccountId === acc.id ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {employeesAccountId === acc.id && (
                    <div style={{ padding: '0.5rem 0' }}>
                      {loadingEmployees ? (
                        <p style={{ textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.85rem', padding: '0.75rem 0' }}>
                          {t('loading', { defaultValue: 'Cargando...' })}
                        </p>
                      ) : employees.length === 0 ? (
                        <p style={{ textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.85rem', padding: '0.75rem 0' }}>
                          {t('corporate_no_employees', { defaultValue: 'No hay empleados registrados' })}
                        </p>
                      ) : (
                        employees.map((emp) => (
                          <div key={emp.id} style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '0.5rem 0', borderBottom: '1px solid var(--border-light)',
                          }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <p style={{ margin: 0, fontSize: '0.88rem', fontWeight: 500, color: 'var(--text-primary)' }}>
                                {emp.users?.full_name || formatPhoneForDisplay(emp.users?.phone) || '—'}
                              </p>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.15rem' }}>
                                <span style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)' }}>{formatPhoneForDisplay(emp.users?.phone)}</span>
                                <span style={{
                                  fontSize: '0.68rem', fontWeight: 600, padding: '0.1rem 0.45rem', borderRadius: '999px',
                                  background: emp.role === 'admin' ? '#eff6ff' : 'var(--border-light)',
                                  color: emp.role === 'admin' ? '#2563eb' : 'var(--text-secondary)',
                                }}>
                                  {emp.role === 'admin'
                                    ? t('corporate_role_admin', { defaultValue: 'Administrador' })
                                    : t('corporate_role_employee', { defaultValue: 'Empleado' })}
                                </span>
                              </div>
                            </div>
                            {isAdmin && emp.user_id !== userId && emp.user_id !== acc.created_by && (
                              <button
                                onClick={() => handleRemoveEmployee(acc.id, emp.user_id)}
                                aria-label={t('corporate_remove_employee', { defaultValue: 'Quitar empleado' })}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: '0.25rem', fontSize: '1.1rem', lineHeight: 1 }}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        ))
                      )}

                      {isAdmin && (
                        showAddEmployee ? (
                          <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: 'var(--bg-light)', borderRadius: '0.5rem', border: '1px solid var(--border-light)' }}>
                            <label style={labelStyle}>{t('corporate_employee_phone', { defaultValue: 'Teléfono del empleado' })}</label>
                            <input
                              type="tel"
                              value={newEmpPhone}
                              onChange={(e) => setNewEmpPhone(e.target.value)}
                              placeholder={t('phone_field.placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                              style={inputStyle}
                            />
                            <p style={{ ...labelStyle, marginTop: '0.6rem' }}>{t('corporate_employee_role', { defaultValue: 'Rol' })}</p>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              {(['employee', 'admin'] as const).map((role) => {
                                const on = newEmpRole === role;
                                return (
                                  <button
                                    key={role}
                                    type="button"
                                    onClick={() => setNewEmpRole(role)}
                                    style={{
                                      flex: 1, padding: '0.5rem', borderRadius: '0.4rem',
                                      border: on ? '1.5px solid var(--primary)' : '1px solid var(--border-light)',
                                      background: on ? 'rgba(255,77,0,0.08)' : 'var(--bg-card)',
                                      color: on ? 'var(--primary-text)' : 'var(--text-secondary)',
                                      fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
                                    }}
                                  >
                                    {role === 'admin'
                                      ? t('corporate_role_admin', { defaultValue: 'Administrador' })
                                      : t('corporate_role_employee', { defaultValue: 'Empleado' })}
                                  </button>
                                );
                              })}
                            </div>
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                              <button
                                onClick={() => handleAddEmployee(acc.id)}
                                disabled={addingEmployee || !newEmpPhone.trim()}
                                style={{
                                  flex: 1, minHeight: 44, padding: '0.6rem', background: 'var(--primary)', color: 'var(--on-primary)',
                                  border: 'none', borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600,
                                  cursor: 'pointer',
                                  // Readable while disabled, not faded to 0.6 (TG-135).
                                  ...(addingEmployee || !newEmpPhone.trim() ? DISABLED_BUTTON_STYLE : {}),
                                }}
                              >
                                {addingEmployee ? t('corporate_adding', { defaultValue: 'Agregando...' }) : t('corporate_add_employee', { defaultValue: 'Agregar empleado' })}
                              </button>
                              <button
                                onClick={() => { setShowAddEmployee(false); setNewEmpPhone(''); setNewEmpRole('employee'); }}
                                style={{
                                  padding: '0.6rem 1rem', background: 'transparent', color: 'var(--text-secondary)',
                                  border: '1px solid var(--border-light)', borderRadius: '0.5rem', fontSize: '0.85rem', cursor: 'pointer',
                                }}
                              >
                                {t('corporate_cancel', { defaultValue: 'Cancelar' })}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            onClick={() => setShowAddEmployee(true)}
                            style={{
                              width: '100%', padding: '0.6rem', marginTop: '0.6rem',
                              background: 'transparent', color: 'var(--primary-text)',
                              border: '1px solid var(--primary)', borderRadius: '0.5rem',
                              fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
                            }}
                          >
                            + {t('corporate_add_employee', { defaultValue: 'Agregar empleado' })}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {/* Employee Reports (admin only) */}
                {isAdmin && (
                  <div style={{ marginTop: '0.75rem' }}>
                    <button
                      onClick={() => toggleReports(acc.id)}
                      style={{
                        width: '100%', padding: '0.65rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        background: 'transparent', border: 'none', borderTop: '1px solid var(--border-light)',
                        cursor: 'pointer', color: 'var(--text-primary)',
                      }}
                    >
                      <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                        {t('corporate_employee_reports', { defaultValue: 'Reportes por empleado' })}
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                        style={{ transform: reportsAccountId === acc.id ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {reportsAccountId === acc.id && (
                      <div style={{ padding: '0.75rem 0' }}>
                        {/* Month selector */}
                        <div style={{ marginBottom: '0.75rem' }}>
                          <input
                            type="month"
                            value={reportMonth}
                            onChange={(e) => {
                              setReportMonth(e.target.value);
                              loadReports(acc.id, e.target.value);
                            }}
                            style={{ ...inputStyle, width: 'auto' }}
                          />
                        </div>

                        {loadingReports ? (
                          <p style={{ textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.85rem' }}>
                            {t('loading', { defaultValue: 'Cargando...' })}
                          </p>
                        ) : employeeReports.length === 0 ? (
                          <p style={{ textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.85rem', padding: '1rem 0' }}>
                            {t('corporate_no_reports', { defaultValue: 'Sin viajes en este período' })}
                          </p>
                        ) : (
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
                              <thead>
                                <tr style={{ borderBottom: '1px solid var(--border-light)' }}>
                                  <th style={{ textAlign: 'left', padding: '0.5rem 0.4rem', color: 'var(--text-tertiary)', fontWeight: 600, fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                    {t('corporate_report_employee', { defaultValue: 'Empleado' })}
                                  </th>
                                  <th style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-tertiary)', fontWeight: 600, fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                    {t('corporate_report_rides', { defaultValue: 'Viajes' })}
                                  </th>
                                  <th style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-tertiary)', fontWeight: 600, fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                    {t('corporate_report_total', { defaultValue: 'Total' })}
                                  </th>
                                  <th style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-tertiary)', fontWeight: 600, fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                    {t('corporate_report_avg', { defaultValue: 'Promedio' })}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {employeeReports.map((r) => (
                                  <tr key={r.user_id} style={{ borderBottom: '1px solid var(--border-light)' }}>
                                    <td style={{ padding: '0.5rem 0.4rem' }}>
                                      <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{r.name}</span>
                                      <br />
                                      <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>{formatPhoneForDisplay(r.phone)}</span>
                                    </td>
                                    <td style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-primary)' }}>{r.total_rides}</td>
                                    <td style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-primary)', fontWeight: 500 }}>{Math.round(r.total_spent_trc).toLocaleString('es-CU')}</td>
                                    <td style={{ textAlign: 'right', padding: '0.5rem 0.4rem', color: 'var(--text-secondary)' }}>{Math.round(r.avg_fare_trc).toLocaleString('es-CU')}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Invoice Download (admin only) */}
                {isAdmin && (
                  <div style={{ marginTop: '0.75rem' }}>
                    <div style={{
                      borderTop: '1px solid var(--border-light)', paddingTop: '0.75rem',
                      display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap',
                    }}>
                      <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {t('corporate_invoice', { defaultValue: 'Descargar factura' })}
                      </span>
                      <input
                        type="month"
                        value={invoiceMonth}
                        onChange={(e) => setInvoiceMonth(e.target.value)}
                        style={{ ...inputStyle, width: 'auto', flex: 'none' }}
                      />
                      <button
                        onClick={() => handleDownloadInvoice(acc.id)}
                        disabled={generatingInvoice}
                        style={{
                          padding: '0.5rem 1rem', background: 'var(--primary)', color: 'var(--on-primary)',
                          border: 'none', borderRadius: '0.5rem', fontSize: '0.82rem',
                          fontWeight: 600, cursor: generatingInvoice ? 'not-allowed' : 'pointer',
                          opacity: generatingInvoice ? 0.7 : 1,
                        }}
                      >
                        {generatingInvoice
                          ? t('corporate_generating_invoice', { defaultValue: 'Generando...' })
                          : 'PDF'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}

/** A request the server has, shown until the status read catches up (TG-273). */
function ConfirmedRequest({ outcome, statusUnavailable, onRefresh }: {
  outcome: CorporateRequestOutcome;
  statusUnavailable: boolean;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('web');
  const keys = requestResultKeys(outcome);
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-light)', borderRadius: '1rem', padding: '1.5rem' }}>
      <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t(keys.titleKey)}</h2>
      {outcome.name && (
        <p style={{ fontSize: '0.9rem', color: 'var(--text-primary)', margin: '0 0 0.5rem' }}>
          {t('corporate_request.result_name', { name: outcome.name })}
        </p>
      )}
      {keys.noteKey && <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}>{t(keys.noteKey)}</p>}
      <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>{t(keys.descKey)}</p>
      {statusUnavailable && (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
          {t('corporate_request.result_status_unavailable')}
        </p>
      )}
      <button
        type="button"
        onClick={onRefresh}
        style={{ padding: '0.55rem 1rem', borderRadius: '0.5rem', border: '1px solid var(--border-light)', background: 'transparent', color: 'var(--text-primary)', fontWeight: 600, cursor: 'pointer' }}
      >
        {t('corporate_request.result_refresh')}
      </button>
    </div>
  );
}
