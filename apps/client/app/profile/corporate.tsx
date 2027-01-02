import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ActivityIndicator, View, Alert, Pressable, TextInput, useWindowDimensions } from 'react-native';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { CardCountryField, CardCountryPicker } from '@tricigo/ui/CardCountry';
import { useCardCountry } from '@tricigo/utils/cardCountry';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { CORPORATE_RIDE_KINDS, RECHARGE_LIMITS, checkRechargeAmount, corporateAllowedKinds, formatTRC, getErrorMessage, cubaTimeZone, formatPhoneForDisplay, removedPersonRidesText, type CompanyOpenRides } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useCorporateAccounts } from '@/hooks/useCorporateAccounts';
import { useAuthStore } from '@/stores/auth.store';
import { useCompanyBilling } from '@/hooks/useCompanyBilling';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { AppError, authService, CORPORATE_RIDES_CHANGED, corporateService, paymentService, invoiceService, isBillingCountryNeeded, type CorporateRequestOutcome } from '@tricigo/api';
import { corporateRequests } from '@/lib/corporateRequests';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import { corporateStatusBadge } from '@/utils/corporateStatus';
import { useNetopiaCheckout } from '@/components/NetopiaCheckout';
import * as Sharing from 'expo-sharing';
import Toast from 'react-native-toast-message';
// Bugfix: same as rides.tsx — cacheDirectory + EncodingType live in the
// /legacy entrypoint post-SDK migration, otherwise the CSV export path
// throws at runtime.
import * as FileSystem from 'expo-file-system/legacy';
import { Ionicons } from '@expo/vector-icons';
import { colors, SCREEN_HEADER_TOP } from '@tricigo/theme';
import type { CorporateAccount, CorporateEmployeeWithUser, CorporateEmployeeRole, EmployeeReport } from '@tricigo/types';

const SERVICE_LABELS: Record<string, { labelKey: string; defaultLabel: string }> = {
  triciclo_basico: { labelKey: 'corporate.service_triciclo_basico', defaultLabel: 'Triciclo' },
  triciclo_premium: { labelKey: 'service_type.triciclo_premium', defaultLabel: 'Triciclo Premium' },
  moto_standard: { labelKey: 'service_type.moto_standard', defaultLabel: 'Moto' },
  auto_standard: { labelKey: 'service_type.auto_standard', defaultLabel: 'Auto' },
  auto_confort: { labelKey: 'service_type.auto_confort', defaultLabel: 'Confort' },
  mensajeria: { labelKey: 'service_type.mensajeria', defaultLabel: 'Mensajería' },
};

/** Put a word in bold inside a translated sentence: `{{name}}` is replaced by this mark, then split on it. */
const NAME_MARK = '\u2063';

/** Figures side by side: one that does not fit beside the other goes under it, whole. */
const FIGURES_ROW = { flexWrap: 'wrap', columnGap: 12, rowGap: 8 } as const;
const FIGURE = { maxWidth: '100%' } as const;

export default function CorporateProfileScreen() {
  const { t } = useTranslation('rider');
  // With large text the figures go one under the other, all from the same edge.
  const figureAtEnd = useWindowDimensions().fontScale > 1.3 ? FIGURE : { ...FIGURE, alignItems: 'flex-end' as const };
  const serviceLabel = (svc: string) => {
    const entry = SERVICE_LABELS[svc];
    return entry ? t(entry.labelKey, { defaultValue: entry.defaultLabel }) : svc;
  };
  const router = useRouter();
  const userId = useAuthStore((s) => s.user?.id);
  // NETOPIA card checkout: in-app WebView routed through the VPS CONNECT proxy
  // when enabled, else falls back to the system browser. See NetopiaCheckout.
  const { present: presentNetopiaCheckout, prewarm: prewarmNetopiaProxy, checkoutElement: netopiaCheckoutElement } =
    useNetopiaCheckout();
  const { accounts, loading, refetch: refetchAccounts } = useCorporateAccounts();

  // Pending/rejected request status — only shown when the user has no
  // approved memberships to render the dashboard for.
  // Each status read keeps the account it was read for. Only the signed-in
  // account's read is shown: after a sign out or another account signs in,
  // the previous account's request (approved, pending or rejected) and its
  // company name are never shown, and they come back if it signs in again
  // (TG-273 B1).
  const [requestRead, setRequestRead] = useState<{ ownerId: string; row: CorporateAccount | null; failed: boolean } | null>(null);
  const requestOwn = userId && requestRead?.ownerId === userId ? requestRead : null;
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

  useEffect(() => {
    let cancelled = false;
    if (!userId) return;
    const ownerId = userId;
    setRequestLoading(true);
    corporateService.getRequestStatus(ownerId)
      .then((data) => { if (!cancelled) setRequestRead({ ownerId, row: data, failed: false }); })
      .catch(() => { if (!cancelled) setRequestRead({ ownerId, row: null, failed: true }); })
      .finally(() => { if (!cancelled) setRequestLoading(false); });
    return () => { cancelled = true; };
  }, [userId, requestVersion]);

  // TG-273. The confirmation is the signed-in account's only: a previous
  // account's confirmation is never shown to, or confirmed by, the next one.
  const ownConfirmed = confirmed && confirmed.ownerId === userId ? confirmed : null;
  // The server's current version of that request, when the status read has it.
  const confirmedStatus = ownConfirmed && requestStatus?.id === ownConfirmed.accountId ? requestStatus : null;
  // An approved request shows as its account in the list. Until the list has
  // it, the confirmation stays (with the approved status) and the pointer
  // stays: an approved request is never offered as a new empty form.
  const confirmedInList = !!ownConfirmed && accounts.some((a) => a.id === ownConfirmed.accountId);
  const confirmedPresented = !!ownConfirmed
    && (confirmedInList || (!!confirmedStatus && confirmedStatus.status !== 'approved'));
  useEffect(() => {
    if (userId && ownConfirmed && confirmedPresented) {
      void corporateRequests.confirm(userId, ownConfirmed);
    }
  }, [userId, ownConfirmed, confirmedPresented]);
  const showConfirmed = !!ownConfirmed && !confirmedPresented;
  // Approved but not in the list yet: read the list again.
  const approvedNotListed = requestStatus?.status === 'approved' && !accounts.some((a) => a.id === requestStatus.id);
  useEffect(() => {
    if (userId && approvedNotListed) refetchAccounts();
  }, [userId, approvedNotListed, requestStatus, refetchAccounts]);
  const refreshRequest = useCallback(() => {
    setRequestVersion((v) => v + 1);
    refetchAccounts();
  }, [refetchAccounts]);

  // Stale-on-mount: on focus / app foreground, re-check the request status (bump
  // the version) and re-fetch the accounts list, so an admin approval/denial
  // shows without a full restart.
  // An open "Facturación" is read again too: its figures are as old as the rest.
  const readOpenBillingRef = useRef<() => void>(() => {});
  const refetchCorporate = useCallback(() => {
    setRequestVersion((v) => v + 1);
    refetchAccounts();
    readOpenBillingRef.current();
  }, [refetchAccounts]);
  useRefreshOnFocus(refetchCorporate);

  // The person whose open rides are being read, before the question that removes them.
  const [readingRidesOf, setReadingRidesOf] = useState<string | null>(null);

  // Role map: accountId -> role (loaded eagerly)
  const [roleMap, setRoleMap] = useState<Record<string, CorporateEmployeeRole | null>>({});

  useEffect(() => {
    if (!userId || accounts.length === 0) return;
    Promise.all(
      accounts.map(async (acc) => {
        const role = await corporateService.getEmployeeRole(acc.id, userId);
        return [acc.id, role] as const;
      }),
    ).then((entries) => {
      setRoleMap(Object.fromEntries(entries));
    });
  }, [userId, accounts]);

  // Employee management state
  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(null);
  const [employees, setEmployees] = useState<CorporateEmployeeWithUser[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(false);

  // Add employee sheet
  const [addSheetVisible, setAddSheetVisible] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<CorporateEmployeeRole>('employee');
  const [addingEmployee, setAddingEmployee] = useState(false);

  // Policy editor state
  const [policyExpanded, setPolicyExpanded] = useState<string | null>(null);
  const [policyForm, setPolicyForm] = useState({
    monthly_budget_trc: 0,
    per_ride_cap_trc: 0,
    allowed_service_types: [] as string[],
    allowed_hours_start: '',
    allowed_hours_end: '',
  });
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Billing state
  const [billingExpanded, setBillingExpanded] = useState<string | null>(null);
  const { billingOf, readBilling, readCredited } = useCompanyBilling();
  const [retryingBilling, setRetryingBilling] = useState<string | null>(null);
  // For what ends after a wait (a payment takes up to 40 s): the list and the section of now.
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  readOpenBillingRef.current = () => { if (billingExpanded) void readBilling(billingExpanded); };
  // The month ended with the section open.
  const openMonthEnded = billingExpanded !== null && billingOf(billingExpanded).monthEnded;
  useEffect(() => { if (openMonthEnded) readOpenBillingRef.current(); }, [openMonthEnded]);

  // Recharge state
  const [rechargeAmount, setRechargeAmount] = useState('');
  // Whose payment is on its way: somebody else who signs in meanwhile can pay (TG-493).
  const [rechargingFor, setRechargingFor] = useState<string | null>(null);
  const recharging = !!userId && rechargingFor === userId;
  // TG-491: the card of whoever pays for the company. Starts with the country of the phone they confirmed.
  const { country: cardCountry, choose: chooseCardCountry, payment: cardCountryPayment, refused: refusedCardCountry, changed: cardCountryChanged } = useCardCountry(userId, authService.getConfirmedPhone, authService.onSessionChange, recharging);
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [countryMissing, setCountryMissing] = useState(false);

  // Invoice state
  const [generatingInvoice, setGeneratingInvoice] = useState(false);
  const [invoiceMonth, setInvoiceMonth] = useState(() => new Date().getMonth() + 1);
  const [invoiceYear, setInvoiceYear] = useState(() => new Date().getFullYear());

  // Reports month filter
  const [reportMonth, setReportMonth] = useState(() => new Date().getMonth() + 1);
  const [reportYear, setReportYear] = useState(() => new Date().getFullYear());

  // Employee reports state
  const [reportsExpanded, setReportsExpanded] = useState<string | null>(null);
  const [employeeReports, setEmployeeReports] = useState<EmployeeReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);

  const loadEmployees = useCallback(async (accountId: string) => {
    setLoadingEmployees(true);
    try {
      const emps = await corporateService.getEmployees(accountId);
      setEmployees(emps);
    } catch {
      setEmployees([]);
    } finally {
      setLoadingEmployees(false);
    }
  }, []);

  const handleToggleEmployees = (accountId: string) => {
    if (expandedAccountId === accountId) {
      setExpandedAccountId(null);
      setEmployees([]);
    } else {
      setExpandedAccountId(accountId);
      loadEmployees(accountId);
    }
  };

  const handleAddEmployee = async () => {
    if (!expandedAccountId || !newPhone.trim() || !userId) return;
    setAddingEmployee(true);
    try {
      await corporateService.addEmployee(expandedAccountId, newPhone.trim(), newRole, userId);
      setAddSheetVisible(false);
      setNewPhone('');
      setNewRole('employee');
      await loadEmployees(expandedAccountId);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      Alert.alert(
        t('common:errors.generic_title', { defaultValue: 'Error' }),
        code === 'USER_NOT_FOUND'
          ? t('corporate.employee_not_found', { defaultValue: 'No hay ninguna cuenta TriciGo con ese teléfono confirmado.' })
          : code === 'EMPLOYEE_ALREADY_EXISTS'
            ? t('corporate.employee_exists', { defaultValue: 'Esa persona ya es empleada de esta empresa.' })
            : getErrorMessage(err),
      );
    } finally {
      setAddingEmployee(false);
    }
  };

  /** The question, with what happens to the person's rides (TG-492): `rides` is null while the server has no rule for them. */
  const askToRemove = (accountId: string, empUserId: string, empName: string, rides: CompanyOpenRides | null, changed = false) => {
    Alert.alert(
      t('corporate.remove_employee_title', { defaultValue: 'Quitar empleado' }),
      [
        t('corporate.remove_employee_confirm', { defaultValue: '¿Quitar a {{name}}?', name: empName }),
        ...(changed ? [t('common:company_rides.changed')] : []),
        ...(rides ? removedPersonRidesText(t, rides) : []),
      ].join('\n\n'),
      [
        { text: t('common:cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('corporate.remove_employee_button'),
          style: 'destructive',
          onPress: async () => {
            try {
              await corporateService.removeEmployee(accountId, empUserId, rides);
              await loadEmployees(accountId);
            } catch (err) {
              // A driver took one meanwhile: the person decides again, with the numbers of now.
              if (err instanceof AppError && err.code === CORPORATE_RIDES_CHANGED) {
                askToRemove(accountId, empUserId, empName, err.details as unknown as CompanyOpenRides, true);
                return;
              }
              Alert.alert(t('common:errors.generic_title', { defaultValue: 'Error' }), getErrorMessage(err, t));
            }
          },
        },
      ],
    );
  };

  const roleName = (role: CorporateEmployeeRole) => role === 'admin'
    ? t('corporate.role_admin', { defaultValue: 'Administrador' })
    : t('corporate.role_employee', { defaultValue: 'Empleado' });

  const handleRemoveEmployee = async (empUserId: string, empName: string) => {
    if (!expandedAccountId) return;
    setReadingRidesOf(empUserId);
    try {
      askToRemove(expandedAccountId, empUserId, empName, await corporateService.getOpenRides(expandedAccountId, empUserId));
    } catch (err) {
      Alert.alert(t('common:errors.generic_title', { defaultValue: 'Error' }), getErrorMessage(err, t));
    } finally {
      setReadingRidesOf(null);
    }
  };

  const handleToggleBilling = (accountId: string) => {
    if (billingExpanded === accountId) {
      setBillingExpanded(null);
      return;
    }
    setBillingExpanded(accountId);
    void readBilling(accountId);
  };

  /** The companies of one creator share a wallet: a payment to one changes the balance of all. */
  const readCreditedWallet = (accountId: string) => {
    const owner = accountsRef.current.find((a) => a.id === accountId)?.created_by;
    return readCredited(accountId, accountsRef.current.filter((a) => owner && a.created_by === owner).map((a) => a.id));
  };

  const retryBilling = async (accountId: string) => {
    setRetryingBilling(accountId);
    await readBilling(accountId);
    setRetryingBilling((now) => (now === accountId ? null : now));
  };

  const handleDownloadInvoice = async (accountId: string) => {
    setGeneratingInvoice(true);
    try {
      const data = await invoiceService.generateMonthlyInvoice(accountId, invoiceYear, invoiceMonth);

      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF();

      doc.setFontSize(18);
      doc.text('TriciGo', 14, 20);
      doc.setFontSize(10);
      doc.text('Factura Corporativa', 14, 27);

      doc.setFontSize(11);
      doc.text(data.account_name, 14, 40);
      if (data.tax_id) doc.text(`NIT: ${data.tax_id}`, 14, 46);

      doc.setFontSize(12);
      doc.text(`Período: ${data.period}`, 130, 40);

      const startY = 60;
      doc.setFillColor(240, 240, 240);
      doc.rect(14, startY, 182, 8, 'F');
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('Fecha', 16, startY + 5.5);
      doc.text('Empleado', 50, startY + 5.5);
      doc.text('Monto TriciCoin', 160, startY + 5.5);

      doc.setFont('helvetica', 'normal');
      let y = startY + 14;
      for (const item of data.items) {
        if (y > 270) { doc.addPage(); y = 20; }
        doc.text(new Date(item.date).toLocaleDateString('es-CU', { day: '2-digit', month: 'short', timeZone: cubaTimeZone(item.date) }), 16, y);
        doc.text(item.employee_name.substring(0, 30), 50, y);
        doc.text(item.fare_trc.toFixed(2), 160, y);
        y += 7;
      }

      y += 5;
      doc.line(14, y, 196, y);
      y += 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(`Total: ${data.total_trc.toFixed(2)} TriciCoin (${data.total_rides} viajes)`, 14, y);

      // Bugfix: `.split(',')[1]` can be `undefined` under
      // noUncheckedIndexedAccess; writeAsStringAsync requires a string.
      // jspdf's datauristring always looks like "data:...,BASE64" so in
      // practice the index exists, but we fall back to the raw output
      // to avoid writing `undefined` as a string literal if the format
      // ever changes.
      const base64 = doc.output('datauristring').split(',')[1] ?? doc.output('datauristring');
      const filename = `factura-${data.period.replace(/\s/g, '_')}.pdf`;
      const filePath = `${FileSystem.cacheDirectory}${filename}`;
      await FileSystem.writeAsStringAsync(filePath, base64, { encoding: FileSystem.EncodingType.Base64 });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(filePath, { mimeType: 'application/pdf' });
      } else {
        Alert.alert('PDF', t('corporate.invoice_saved', { defaultValue: 'Factura generada' }));
      }
    } catch (err) {
      Alert.alert(t('common:errors.generic_title', { defaultValue: 'Error' }), getErrorMessage(err));
    } finally {
      setGeneratingInvoice(false);
    }
  };

  // PR-CORP-2: real NETOPIA recharge for corporate wallet.
  // Mirrors apps/driver/app/wallet/recharge.tsx pattern (WebBrowser
  // openAuthSessionAsync + poll intent status), but credits the
  // corporate_cash wallet via process_recharge_payment branch
  // (recognized by corporate_account_id on the intent row).
  //
  // Return-URL bridge: apps/client/app/app/client/profile/corporate.tsx
  // catches the universal-link return and redirects here with ?intent=.
  const RETURN_URL_BASE = 'https://tricigo.com/app/client/profile/corporate';

  const handleRecharge = async (accountId: string) => {
    if (!userId) return;
    // "100,50" is 100.50, as on the web; "10,000" and "100abc" are refused, never turned into another amount.
    const { amountUsd } = checkRechargeAmount(rechargeAmount, RECHARGE_LIMITS.corporate);
    if (amountUsd === null) {
      Alert.alert(
        t('common:errors.generic_title', { defaultValue: 'Error' }),
        t('corporate.recharge_invalid_range', { defaultValue: 'Monto inválido (rango: $100–$10,000 USD)' }),
      );
      return;
    }
    if (!cardCountryPayment) {
      setCountryMissing(true);
      return;
    }
    // Once another account signs in, nothing of this payment is theirs. The server follows it on its own.
    const isTheirs = () => useAuthStore.getState().user?.id !== userId;
    setRechargingFor(userId);
    try {
      // 1. Create intent — corporate_account_id triggers corp routing
      // PERF: mint the proxy creds in parallel with the intent creation.
      const [result] = await Promise.all([
        paymentService.createRechargeIntent({
          provider: 'netopia',
          userId,
          amountUsd,
          ...cardCountryPayment,
          corporateAccountId: accountId,
          returnUrl: RETURN_URL_BASE,
        }),
        prewarmNetopiaProxy(),
      ]);
      if (isTheirs()) return;
      if (!result.redirectUrl) {
        throw new Error(
          t('common:wallet.recharge_no_url', { defaultValue: 'El procesador no devolvió URL de pago' }),
        );
      }

      // 2. Open the hosted page in the in-app NETOPIA checkout WebView (VPS
      //    CONNECT proxy when enabled, else falls back to WebBrowser).
      const outcome = await presentNetopiaCheckout({
        account: userId,
        url: result.redirectUrl,
        returnUrlBase: RETURN_URL_BASE,
        intentId: result.intentId,
        amountUsd,
      });
      if (outcome === 'abandoned' || isTheirs()) return;

      // 3. Always poll — browser dismissal type is not a reliable signal.
      Toast.show({
        type: 'info',
        text1: t('common:wallet.processing_recharge', { defaultValue: 'Verificando tu pago…' }),
      });
      const final = await paymentService.pollIntentStatus(result.intentId, 20, 2000);
      if (isTheirs()) return;

      if (final.status === 'completed') {
        Toast.show({
          type: 'success',
          text1: t('corporate.recharge_success', { defaultValue: 'Recarga exitosa' }),
        });
        setRechargeAmount('');
        await readCreditedWallet(accountId);
      } else if (final.status === 'failed') {
        Alert.alert(
          t('common:errors.generic_title', { defaultValue: 'Error' }),
          t('corporate.recharge_failed', { defaultValue: 'El pago no se procesó.' }),
        );
      } else {
        Alert.alert(
          t('corporate.recharge_pending_title', { defaultValue: 'Verificando' }),
          t('corporate.recharge_pending_msg', { defaultValue: 'El pago sigue en proceso. Vuelve en unos minutos a revisar el saldo.' }),
        );
      }
    } catch (err) {
      if (isTheirs()) return;
      // The country on the form is not the one of the phone any more: it shows it, or asks for it.
      if (isBillingCountryNeeded(err)) {
        refusedCardCountry(err.country);
        setCountryMissing(true);
        return;
      }
      Alert.alert(t('common:errors.generic_title', { defaultValue: 'Error' }), getErrorMessage(err, t));
    } finally {
      setRechargingFor((who) => (who === userId ? null : who));
    }
  };

  // Handle return-URL from NETOPIA universal link: if `?intent=<id>` is
  // present on mount, poll status and refresh balance. The bridge route
  // (apps/client/app/app/client/profile/corporate.tsx) forwards us here.
  const { intent: returnIntent } = useLocalSearchParams<{ intent?: string }>();
  const hasAccounts = accounts.length > 0;
  const handledIntent = useRef<string | null>(null);
  useEffect(() => {
    // The list can arrive after the screen: the payment waits for it, and is asked about once.
    if (!returnIntent || !hasAccounts || handledIntent.current === returnIntent) return;
    handledIntent.current = returnIntent;
    let cancelled = false;
    let answered = false;
    (async () => {
      Toast.show({
        type: 'info',
        text1: t('common:wallet.processing_recharge', { defaultValue: 'Verificando tu pago…' }),
      });
      try {
        const final = await paymentService.pollIntentStatus(returnIntent, 20, 2000);
        if (cancelled) return;
        answered = true;
        if (final.status === 'completed') {
          Toast.show({
            type: 'success',
            text1: t('corporate.recharge_success', { defaultValue: 'Recarga exitosa' }),
          });
          // Refresh first account's billing if expanded
          const intentCorpId = final.corporate_account_id;
          if (intentCorpId) {
            setBillingExpanded(intentCorpId);
            await Promise.all([readBilling(intentCorpId), readCreditedWallet(intentCorpId)]);
          }
        }
      } catch {
        // silent on return-url poll failure
      }
    })();
    return () => {
      cancelled = true;
      if (!answered) handledIntent.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnIntent, hasAccounts]);

  const handleToggleReports = useCallback(async (accountId: string) => {
    if (reportsExpanded === accountId) {
      setReportsExpanded(null);
      return;
    }
    setReportsExpanded(accountId);
    setLoadingReports(true);
    try {
      const data = await corporateService.getEmployeeReport(accountId, reportYear, reportMonth);
      setEmployeeReports(data);
    } catch {
      setEmployeeReports([]);
    } finally {
      setLoadingReports(false);
    }
  }, [reportsExpanded, reportYear, reportMonth]);

  // Reload reports when month/year changes while expanded
  useEffect(() => {
    if (!reportsExpanded) return;
    setLoadingReports(true);
    corporateService.getEmployeeReport(reportsExpanded, reportYear, reportMonth)
      .then(setEmployeeReports)
      .catch(() => setEmployeeReports([]))
      .finally(() => setLoadingReports(false));
  }, [reportYear, reportMonth, reportsExpanded]);

  const handleTogglePolicy = (acc: CorporateAccount) => {
    if (policyExpanded === acc.id) {
      setPolicyExpanded(null);
    } else {
      setPolicyExpanded(acc.id);
      setPolicyForm({
        monthly_budget_trc: acc.monthly_budget_trc,
        per_ride_cap_trc: acc.per_ride_cap_trc,
        allowed_service_types: corporateAllowedKinds(acc.allowed_service_types),
        allowed_hours_start: acc.allowed_hours_start ?? '',
        allowed_hours_end: acc.allowed_hours_end ?? '',
      });
    }
  };

  const toggleServiceType = (svc: string) => {
    setPolicyForm((prev) => ({
      ...prev,
      allowed_service_types: prev.allowed_service_types.includes(svc)
        ? prev.allowed_service_types.filter((s) => s !== svc)
        : [...prev.allowed_service_types, svc],
    }));
  };

  const handleSavePolicy = async (accountId: string) => {
    setSavingPolicy(true);
    try {
      await corporateService.updateAccount(accountId, {
        monthly_budget_trc: policyForm.monthly_budget_trc,
        per_ride_cap_trc: policyForm.per_ride_cap_trc,
        allowed_service_types: policyForm.allowed_service_types,
        allowed_hours_start: policyForm.allowed_hours_start || null,
        allowed_hours_end: policyForm.allowed_hours_end || null,
      });
      Alert.alert(
        t('corporate.policies_saved_title', { defaultValue: 'Guardado' }),
        t('corporate.policies_saved_msg', { defaultValue: 'Las políticas se actualizaron correctamente' }),
      );
      setPolicyExpanded(null);
      refetchAccounts();
    } catch (err) {
      Alert.alert(t('common:errors.generic_title', { defaultValue: 'Error' }), getErrorMessage(err));
    } finally {
      setSavingPolicy(false);
    }
  };

  return (
    <Screen bg="cuban" padded scroll>
      {netopiaCheckoutElement}
      <View style={{ paddingTop: SCREEN_HEADER_TOP }}>
        <ScreenHeader
          title={t('corporate.title', { defaultValue: 'Cuenta Corporativa' })}
          onBack={() => router.back()}
        />
      </View>

      {/* A fleet of drivers is separate from a company for rides, so this stays
          whatever the state of the request or the accounts below. */}
      <Pressable
        onPress={() => router.push('/profile/fleet')}
        accessibilityRole="button"
        accessibilityLabel={t('driver:fleet.entry_title', { defaultValue: 'Flota de conductores' })}
        accessibilityHint={t('driver:fleet.entry_subtitle', { defaultValue: 'Registra tu flota o mira tus conductores' })}
        style={{ minHeight: 44, marginTop: 16 }}
      >
        <Card variant="outlined" padding="lg">
          <View className="flex-row items-center gap-3">
            <Ionicons name="car-sport-outline" size={22} color={colors.primary[500]} />
            <View className="flex-1">
              <Text variant="body" className="font-semibold">
                {t('driver:fleet.entry_title', { defaultValue: 'Flota de conductores' })}
              </Text>
              <Text variant="caption" color="secondary">
                {t('driver:fleet.entry_subtitle', { defaultValue: 'Registra tu flota o mira tus conductores' })}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.neutral[400]} />
          </View>
        </Card>
      </Pressable>

      {loading && (
        <Text variant="body" color="secondary" className="text-center mt-8">
          {t('common:loading', { defaultValue: 'Cargando...' })}
        </Text>
      )}

      {!loading && accounts.length === 0 && !!userId && requestOwn && !requestLoading && (
        <>
          {showConfirmed && ownConfirmed && (
            <ConfirmedRequest
              outcome={confirmedStatus ? { ...ownConfirmed, status: confirmedStatus.status, name: confirmedStatus.name ?? ownConfirmed.name } : ownConfirmed}
              statusUnavailable={requestReadFailed || !confirmedStatus}
              onRefresh={refreshRequest}
            />
          )}

          {/* Approved, the account is not in the list yet: never a new form. */}
          {!showConfirmed && requestStatus?.status === 'approved' && (
            <ConfirmedRequest
              outcome={{ ownerId: requestOwn.ownerId, requestId: '', accountId: requestStatus.id, status: 'approved', name: requestStatus.name ?? null, kind: 'accepted' }}
              statusUnavailable={false}
              onRefresh={refreshRequest}
            />
          )}

          {/* Pending review */}
          {!showConfirmed && requestStatus?.status === 'pending' && (
            <Card variant="outlined" padding="lg" className="mt-6">
              <View className="flex-row items-center gap-2 mb-2">
                <Ionicons name="hourglass-outline" size={20} color={colors.primary[500]} />
                <Text variant="h4">
                  {t('corporate.request_pending_title', { defaultValue: 'Solicitud en revisión' })}
                </Text>
              </View>
              <Text variant="bodySmall" color="secondary" className="mb-3">
                {(() => {
                  const [before, after = ''] = t('corporate.request_received_body', {
                    defaultValue:
                      'Recibimos tu solicitud para {{name}}. Nuestro equipo la está revisando y te contactaremos en 1–2 días hábiles.',
                    name: NAME_MARK,
                  }).split(NAME_MARK);
                  return (
                    <>
                      {before}
                      <Text className="font-semibold">{requestStatus.name}</Text>
                      {after}
                    </>
                  );
                })()}
              </Text>
              <View className="border-t border-neutral-100 dark:border-cuban-dark-border pt-3">
                <Text variant="caption" color="secondary">
                  {t('corporate.request_contact_label', { defaultValue: 'Contacto registrado' })}
                </Text>
                <Text variant="body">{formatPhoneForDisplay(requestStatus.contact_phone)}</Text>
                {requestStatus.contact_email && (
                  <Text variant="bodySmall" color="secondary">{requestStatus.contact_email}</Text>
                )}
              </View>
            </Card>
          )}

          {/* Rejected — allow resubmit */}
          {!showConfirmed && requestStatus?.status === 'rejected' && (
            <View className="mt-6">
              {/* `!` is load-bearing: NativeWind resolves same-specificity classes by
                  CSS order, and Tailwind emits bg-error-* before the filled
                  variant's bg-neutral-*, so without it the card stays neutral. */}
              <Card variant="filled" padding="lg" className="mb-3 !bg-error-light dark:!bg-error/20">
                <View className="flex-row items-center gap-2 mb-2">
                  <Ionicons name="close-circle-outline" size={20} color={colors.error.DEFAULT} />
                  <Text variant="h4" color="error">
                    {t('corporate.request_rejected_title', { defaultValue: 'Solicitud rechazada' })}
                  </Text>
                </View>
                {requestStatus.suspended_reason && (
                  <Text variant="bodySmall" color="secondary">
                    {t('corporate.request_rejected_reason', {
                      defaultValue: 'Motivo: {{reason}}',
                      reason: (() => {
                        try {
                          const parsed = JSON.parse(requestStatus.suspended_reason);
                          return parsed?.reason ?? requestStatus.suspended_reason;
                        } catch {
                          return requestStatus.suspended_reason;
                        }
                      })(),
                    })}
                  </Text>
                )}
                <Text variant="bodySmall" color="secondary" className="mt-2">
                  {t('corporate.request_rejected_hint', {
                    defaultValue: 'Puedes corregir los datos y volver a enviar la solicitud.',
                  })}
                </Text>
              </Card>
              <CorporateRequestForm
                onSubmitted={onRequestSubmitted}
                shownAccountId={requestStatus.id}
              />
            </View>
          )}

          {/* No request yet — show form */}
          {!showConfirmed && !requestStatus && (
            <CorporateRequestForm
              onSubmitted={onRequestSubmitted}
            />
          )}
        </>
      )}

      {accounts.map((acc) => {
        const isAdmin = roleMap[acc.id] === 'admin';
        const { month: monthRead, balance: balanceRead } = billingOf(acc.id);
        const month = monthRead && monthRead.value;
        const balance = balanceRead && balanceRead.value;
        const statusBadge = corporateStatusBadge(acc.status);
        return (
        <Card key={acc.id} variant="outlined" padding="lg" className="mb-4 mt-4">
          {/* With a large font, or a long name, the state goes under the name whole. */}
          <View className="flex-row items-center justify-between mb-3" style={{ flexWrap: 'wrap', columnGap: 8, rowGap: 4 }}>
            <Text variant="h4">{acc.name}</Text>
            <StatusBadge
              label={t(statusBadge.labelKey, { defaultValue: statusBadge.label })}
              variant={statusBadge.variant}
            />
          </View>

          <View className="mb-3">
            <Text variant="caption" color="secondary">
              {t('corporate.contact', { defaultValue: 'Contacto' })}
            </Text>
            <Text variant="body">{formatPhoneForDisplay(acc.contact_phone)}</Text>
            {acc.contact_email && (
              <Text variant="bodySmall" color="secondary">{acc.contact_email}</Text>
            )}
          </View>

          {acc.monthly_budget_trc > 0 && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('corporate.budget_remaining')}
              </Text>
              <View className="flex-row items-center mt-1">
                <View
                  className="h-2 rounded-full bg-primary-500"
                  style={{
                    width: `${Math.max(0, Math.min(100, ((acc.monthly_budget_trc - acc.current_month_spent) / acc.monthly_budget_trc) * 100))}%`,
                  }}
                />
                <View className="h-2 flex-1 rounded-full bg-neutral-200" />
              </View>
              <Text variant="caption" color="accent" className="mt-1">
                {formatTRC(acc.monthly_budget_trc - acc.current_month_spent)} / {formatTRC(acc.monthly_budget_trc)}
              </Text>
            </View>
          )}

          {acc.per_ride_cap_trc > 0 && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('corporate.per_ride_cap', { defaultValue: 'Máximo por viaje' })}
              </Text>
              <Text variant="body">{formatTRC(acc.per_ride_cap_trc)}</Text>
            </View>
          )}

          {acc.allowed_service_types.length > 0 && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('corporate.allowed_services', { defaultValue: 'Servicios permitidos' })}
              </Text>
              <Text variant="body">
                {corporateAllowedKinds(acc.allowed_service_types).map((svc) => serviceLabel(svc)).join(', ')}
              </Text>
            </View>
          )}

          {acc.allowed_hours_start && acc.allowed_hours_end && (
            <View className="mb-3">
              <Text variant="caption" color="secondary">
                {t('corporate.allowed_hours', { defaultValue: 'Horario permitido' })}
              </Text>
              <Text variant="body">{acc.allowed_hours_start} - {acc.allowed_hours_end}</Text>
            </View>
          )}

          {/* Employee management toggle */}
          <Pressable
            onPress={() => handleToggleEmployees(acc.id)}
            className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100 dark:border-cuban-dark-border"
            accessibilityRole="button"
            accessibilityLabel={t('corporate.employees_section', { defaultValue: 'Empleados' })}
          >
            <View className="flex-1 flex-row items-center gap-2">
              <Ionicons name="people-outline" size={18} color={colors.neutral[500]} />
              <Text variant="body" className="font-medium flex-1">
                {t('corporate.employees_section', { defaultValue: 'Empleados' })}
              </Text>
            </View>
            <Ionicons
              name={expandedAccountId === acc.id ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.neutral[400]}
            />
          </Pressable>

          {/* Expanded employees list */}
          {expandedAccountId === acc.id && (
            <View className="mt-2">
              {loadingEmployees ? (
                <Text variant="bodySmall" color="secondary" className="text-center py-3">
                  {t('common:loading', { defaultValue: 'Cargando...' })}
                </Text>
              ) : employees.length === 0 ? (
                <Text variant="bodySmall" color="secondary" className="text-center py-3">
                  {t('corporate.no_employees', { defaultValue: 'No hay empleados registrados' })}
                </Text>
              ) : (
                employees.map((emp) => (
                  <View key={emp.id} className="flex-row items-center justify-between py-2 border-b border-neutral-50 dark:border-cuban-dark-border">
                    <View className="flex-1 mr-2">
                      <Text variant="bodySmall" className="font-medium">
                        {emp.users?.full_name || formatPhoneForDisplay(emp.users?.phone) || '—'}
                      </Text>
                      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                        <Text variant="caption" color="secondary">
                          {formatPhoneForDisplay(emp.users?.phone)}
                        </Text>
                        <StatusBadge
                          label={roleName(emp.role)}
                          variant={emp.role === 'admin' ? 'info' : 'neutral'}
                        />
                        {!emp.is_active && (
                          <StatusBadge label={t('corporate.inactive', { defaultValue: 'Inactivo' })} variant="error" />
                        )}
                      </View>
                    </View>
                    {isAdmin && emp.user_id !== userId && emp.user_id !== acc.created_by && emp.is_active && (
                      <Pressable
                        onPress={() => { void handleRemoveEmployee(emp.user_id, emp.users?.full_name || formatPhoneForDisplay(emp.users?.phone)); }}
                        hitSlop={11}
                        disabled={readingRidesOf !== null}
                        accessibilityRole="button"
                        accessibilityState={{ busy: readingRidesOf === emp.user_id, disabled: readingRidesOf !== null }}
                        accessibilityLabel={t('corporate.remove_employee_title', { defaultValue: 'Quitar empleado' })}
                      >
                        {readingRidesOf === emp.user_id
                          ? <ActivityIndicator size="small" color={colors.error.DEFAULT} />
                          : <Ionicons name="close-circle-outline" size={22} color={colors.error.DEFAULT} />}
                      </Pressable>
                    )}
                  </View>
                ))
              )}

              {isAdmin && (
                <Button
                  title={t('corporate.add_employee', { defaultValue: 'Agregar empleado' })}
                  variant="outline"
                  size="md"
                  fullWidth
                  onPress={() => { setNewPhone(''); setNewRole('employee'); setAddSheetVisible(true); }}
                  className="mt-3"
                />
              )}
            </View>
          )}

          {/* Policy editor section (admin only) */}
          {isAdmin && (
            <>
              <Pressable
                onPress={() => handleTogglePolicy(acc)}
                className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100 dark:border-cuban-dark-border"
                accessibilityRole="button"
                accessibilityLabel={t('corporate.policies_section', { defaultValue: 'Editar políticas' })}
              >
                <View className="flex-1 flex-row items-center gap-2">
                  <Ionicons name="settings-outline" size={18} color={colors.neutral[500]} />
                  <Text variant="body" className="font-medium flex-1">
                    {t('corporate.policies_section', { defaultValue: 'Editar políticas' })}
                  </Text>
                </View>
                <Ionicons
                  name={policyExpanded === acc.id ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.neutral[400]}
                />
              </Pressable>

              {policyExpanded === acc.id && (
                <View className="mt-2 mb-2">
                  <Input
                    label={t('corporate.monthly_budget', { defaultValue: 'Presupuesto mensual (TriciCoin)' })}
                    value={String(policyForm.monthly_budget_trc)}
                    onChangeText={(v) => setPolicyForm((p) => ({ ...p, monthly_budget_trc: parseFloat(v) || 0 }))}
                    keyboardType="numeric"
                  />
                  <View className="h-3" />
                  <Input
                    label={t('corporate.ride_cap', { defaultValue: 'Tope por viaje (TriciCoin)' })}
                    value={String(policyForm.per_ride_cap_trc)}
                    onChangeText={(v) => setPolicyForm((p) => ({ ...p, per_ride_cap_trc: parseFloat(v) || 0 }))}
                    keyboardType="numeric"
                  />
                  <View className="h-3" />
                  <Text variant="caption" color="secondary" className="mb-2">
                    {t('corporate.allowed_services_label', { defaultValue: 'Servicios permitidos' })}
                  </Text>
                  <View className="flex-row flex-wrap gap-2 mb-3">
                    {CORPORATE_RIDE_KINDS.map((svc) => {
                      const selected = policyForm.allowed_service_types.includes(svc);
                      return (
                        <Pressable
                          key={svc}
                          onPress={() => toggleServiceType(svc)}
                          className={`px-3 py-1.5 rounded-lg border ${
                            selected
                              ? 'bg-primary-500 border-primary-500'
                              : 'bg-neutral-50 dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                          }`}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                        >
                          <Text variant="caption" color={selected ? 'inverse' : 'secondary'}>
                            {serviceLabel(svc)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text variant="caption" color="secondary" className="mb-1">
                    {t('corporate.allowed_hours_label', { defaultValue: 'Horario permitido (HH:MM)' })}
                  </Text>
                  <View className="flex-row items-center gap-2 mb-3">
                    <View className="flex-1">
                      <TextInput
                        value={policyForm.allowed_hours_start}
                        onChangeText={(v) => setPolicyForm((p) => ({ ...p, allowed_hours_start: v }))}
                        placeholder="08:00"
                        style={{
                          borderWidth: 1,
                          borderColor: colors.neutral[200],
                          borderRadius: 8,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          fontSize: 14,
                          color: colors.neutral[900],
                        }}
                      />
                    </View>
                    <Text variant="body" color="secondary">—</Text>
                    <View className="flex-1">
                      <TextInput
                        value={policyForm.allowed_hours_end}
                        onChangeText={(v) => setPolicyForm((p) => ({ ...p, allowed_hours_end: v }))}
                        placeholder="18:00"
                        style={{
                          borderWidth: 1,
                          borderColor: colors.neutral[200],
                          borderRadius: 8,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          fontSize: 14,
                          color: colors.neutral[900],
                        }}
                      />
                    </View>
                  </View>
                  <Button
                    title={savingPolicy
                      ? t('corporate.saving_policies', { defaultValue: 'Guardando...' })
                      : t('corporate.save_policies', { defaultValue: 'Guardar políticas' })}
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={savingPolicy}
                    disabled={savingPolicy}
                    onPress={() => handleSavePolicy(acc.id)}
                  />
                </View>
              )}
            </>
          )}

          {/* Billing section (admin only) */}
          {isAdmin && (
            <>
              <Pressable
                onPress={() => handleToggleBilling(acc.id)}
                className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100 dark:border-cuban-dark-border"
                accessibilityRole="button"
                accessibilityLabel={t('corporate.billing_section', { defaultValue: 'Facturación' })}
              >
                <View className="flex-1 flex-row items-center gap-2">
                  <Ionicons name="receipt-outline" size={18} color={colors.neutral[500]} />
                  <Text variant="body" className="font-medium flex-1">
                    {t('corporate.billing_section', { defaultValue: 'Facturación' })}
                  </Text>
                </View>
                <Ionicons
                  name={billingExpanded === acc.id ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.neutral[400]}
                />
              </Pressable>

              {billingExpanded === acc.id && (
                <View className="mt-2">
                  {month === undefined && balance === undefined ? (
                    <Text variant="bodySmall" color="secondary" className="text-center py-3">
                      {t('common:loading', { defaultValue: 'Cargando...' })}
                    </Text>
                  ) : (
                    <>
                      {/* Billing summary card: what could not be read says so, never a 0 (TG-459) */}
                      <Card variant="filled" padding="md" className="mb-3 bg-primary-50">
                        {month ? (
                          <View className="flex-row justify-between mb-2" style={FIGURES_ROW}>
                            <View style={FIGURE}>
                              <Text variant="caption" color="secondary">
                                {t('corporate.billing_total_rides', { defaultValue: 'Viajes este mes' })}
                              </Text>
                              <Text variant="h4">{month.summary.total_rides}</Text>
                            </View>
                            <View style={figureAtEnd}>
                              <Text variant="caption" color="secondary">
                                {t('corporate.billing_total_spent', { defaultValue: 'Total gastado' })}
                              </Text>
                              <Text variant="h4" color="accent">{formatTRC(month.summary.total_spent_trc)}</Text>
                            </View>
                          </View>
                        ) : (
                          <Text variant="body" className="mb-2" accessibilityRole={month === null ? 'alert' : undefined}>
                            {month === null ? t('corporate.billing_load_error') : t('common:loading')}
                          </Text>
                        )}
                        {monthRead?.lastKnown && (
                          <Text variant="caption" color="secondary" className="mb-2" accessibilityLiveRegion="polite">
                            {t('corporate.billing_last_known')}
                          </Text>
                        )}
                        <View className="flex-row justify-between" style={FIGURES_ROW}>
                          {month && (
                            <View style={FIGURE}>
                              <Text variant="caption" color="secondary">
                                {t('corporate.billing_budget_remaining', { defaultValue: 'Presupuesto restante' })}
                              </Text>
                              <Text variant="body" className="font-semibold">
                                {month.summary.budget_remaining_trc < 0
                                  ? t('corporate.billing_unlimited')
                                  : formatTRC(month.summary.budget_remaining_trc)}
                              </Text>
                            </View>
                          )}
                          <View style={month ? figureAtEnd : FIGURE}>
                            <Text variant="caption" color="secondary">
                              {t('corporate.billing_balance', { defaultValue: 'Saldo corporativo' })}
                            </Text>
                            {typeof balance !== 'number' ? (
                              <Text
                                variant="body"
                                accessibilityRole={balance === null ? 'alert' : undefined}
                              >
                                {balance === null ? t('corporate.balance_load_error') : t('common:loading')}
                              </Text>
                            ) : (
                              <Text variant="body" className="font-semibold">{formatTRC(balance)}</Text>
                            )}
                          </View>
                        </View>
                        {balanceRead?.lastKnown && (
                          <Text variant="caption" color="secondary" className="mt-1" accessibilityLiveRegion="polite">
                            {t('home.balance_last_known')}
                          </Text>
                        )}
                        {(month === null || balance === null || monthRead?.lastKnown || balanceRead?.lastKnown) && (
                          <Button
                            title={t('common:retry')}
                            variant="outline"
                            size="md"
                            className="mt-3"
                            loading={retryingBilling === acc.id}
                            onPress={() => { void retryBilling(acc.id); }}
                          />
                        )}
                      </Card>

                      {/* Recharge button (admin) — corporate $100–$10,000 USD per PR F design */}
                      <View className="mb-3">
                        <Input
                          label={t('corporate.recharge_amount_usd', { defaultValue: 'Monto a recargar (USD)' })}
                          value={rechargeAmount}
                          onChangeText={setRechargeAmount}
                          keyboardType="numeric"
                          placeholder="100"
                        />
                        <Text variant="caption" color="secondary" className="mt-1">
                          {t('corporate.recharge_range_hint', { defaultValue: 'Rango: $100 – $10,000 USD' })}
                        </Text>
                        <View className="mt-3">
                          <CardCountryField
                            value={cardCountry}
                            onPress={() => setChoosingCountry(true)}
                            disabled={recharging}
                            error={!countryMissing ? null : !cardCountry ? t('common:wallet.card_country_required') : cardCountryChanged ? t('common:wallet.card_country_changed') : null}
                          />
                        </View>
                        <View className="mt-2">
                          <Button
                            title={recharging
                              ? t('corporate.generating_link', { defaultValue: 'Generando...' })
                              : t('corporate.recharge_btn', { defaultValue: 'Recargar' })}
                            variant="primary"
                            size="md"
                            fullWidth
                            loading={recharging}
                            disabled={recharging || !rechargeAmount.trim()}
                            onPress={() => handleRecharge(acc.id)}
                          />
                        </View>
                      </View>

                      {/* Download invoice */}
                      <View className="mb-3">
                        <Text variant="caption" color="secondary" className="mb-1">
                          {t('corporate.invoice_period', { defaultValue: 'Período de factura' })}
                        </Text>
                        <View className="flex-row items-center mb-2" style={FIGURES_ROW}>
                          <View className="flex-row items-center gap-2" style={{ flexGrow: 1 }}>
                            <Pressable
                              onPress={() => setInvoiceMonth((m) => m > 1 ? m - 1 : 12)}
                              hitSlop={8}
                            >
                              <Ionicons name="chevron-back" size={20} color={colors.neutral[500]} />
                            </Pressable>
                            <Text variant="body" className="font-medium text-center" style={{ flexGrow: 1 }}>
                              {['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][invoiceMonth - 1]} {invoiceYear}
                            </Text>
                            <Pressable
                              onPress={() => setInvoiceMonth((m) => m < 12 ? m + 1 : 1)}
                              hitSlop={8}
                            >
                              <Ionicons name="chevron-forward" size={20} color={colors.neutral[500]} />
                            </Pressable>
                          </View>
                          <View className="flex-row items-center gap-2">
                            <Pressable
                              onPress={() => setInvoiceYear((y) => y - 1)}
                              hitSlop={8}
                            >
                              <Ionicons name="remove-circle-outline" size={20} color={colors.neutral[400]} />
                            </Pressable>
                            <Text variant="caption" color="secondary">{invoiceYear}</Text>
                            <Pressable
                              onPress={() => setInvoiceYear((y) => y + 1)}
                              hitSlop={8}
                            >
                              <Ionicons name="add-circle-outline" size={20} color={colors.neutral[400]} />
                            </Pressable>
                          </View>
                        </View>
                        <Button
                          title={generatingInvoice
                            ? t('corporate.generating_invoice', { defaultValue: 'Generando...' })
                            : t('corporate.download_invoice', { defaultValue: 'Descargar factura PDF' })}
                          variant="outline"
                          size="md"
                          fullWidth
                          loading={generatingInvoice}
                          disabled={generatingInvoice}
                          onPress={() => handleDownloadInvoice(acc.id)}
                        />
                      </View>

                      {/* Recent corporate rides */}
                      {month && month.rides.length > 0 && (
                        <View>
                          <Text variant="bodySmall" color="secondary" className="mb-2">
                            {t('corporate.billing_recent_rides', { defaultValue: 'Viajes recientes' })}
                          </Text>
                          {month.rides.map((ride) => (
                            <View key={ride.id} className="flex-row items-center justify-between py-2 border-b border-neutral-50 dark:border-cuban-dark-border" style={FIGURES_ROW}>
                              <Text variant="caption" color="secondary">
                                {new Date(ride.created_at).toLocaleDateString('es-CU', {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  timeZone: cubaTimeZone(ride.created_at),
                                })}
                              </Text>
                              <Text variant="bodySmall" className="font-medium">{formatTRC(ride.fare_trc)}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </>
                  )}
                </View>
              )}
            </>
          )}

          {/* Employee Reports section (admin only) */}
          {isAdmin && (
            <>
              <Pressable
                onPress={() => handleToggleReports(acc.id)}
                className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100 dark:border-cuban-dark-border"
                accessibilityRole="button"
                accessibilityLabel={t('corporate.reports_section', { defaultValue: 'Reportes por empleado' })}
              >
                <View className="flex-1 flex-row items-center gap-2">
                  <Ionicons name="bar-chart-outline" size={18} color={colors.neutral[500]} />
                  <Text variant="body" className="font-medium flex-1">
                    {t('corporate.reports_section', { defaultValue: 'Reportes por empleado' })}
                  </Text>
                </View>
                <Ionicons
                  name={reportsExpanded === acc.id ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.neutral[400]}
                />
              </Pressable>

              {reportsExpanded === acc.id && (
                <View className="mt-2">
                  {/* Month/year filter */}
                  <View className="flex-row items-center gap-2 mb-3">
                    <Pressable
                      onPress={() => {
                        const newM = reportMonth > 1 ? reportMonth - 1 : 12;
                        const newY = reportMonth > 1 ? reportYear : reportYear - 1;
                        setReportMonth(newM);
                        setReportYear(newY);
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="chevron-back" size={20} color={colors.neutral[500]} />
                    </Pressable>
                    <Text variant="body" className="font-medium flex-1 text-center">
                      {['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][reportMonth - 1]} {reportYear}
                    </Text>
                    <Pressable
                      onPress={() => {
                        const newM = reportMonth < 12 ? reportMonth + 1 : 1;
                        const newY = reportMonth < 12 ? reportYear : reportYear + 1;
                        setReportMonth(newM);
                        setReportYear(newY);
                      }}
                      hitSlop={8}
                    >
                      <Ionicons name="chevron-forward" size={20} color={colors.neutral[500]} />
                    </Pressable>
                  </View>
                  {loadingReports ? (
                    <Text variant="bodySmall" color="secondary" className="text-center py-3">
                      {t('common:loading', { defaultValue: 'Cargando...' })}
                    </Text>
                  ) : employeeReports.length === 0 ? (
                    <Text variant="bodySmall" color="secondary" className="text-center py-3">
                      {t('corporate.no_reports', { defaultValue: 'Sin viajes este mes' })}
                    </Text>
                  ) : (
                    employeeReports.map((r) => (
                      <Card key={r.user_id} variant="filled" padding="sm" className="mb-2 bg-neutral-50 dark:bg-cuban-dark-elev2">
                        <View className="flex-row justify-between items-center mb-1" style={FIGURES_ROW}>
                          <Text variant="bodySmall" className="font-semibold">{r.name}</Text>
                          <Text variant="caption" color="secondary">{formatPhoneForDisplay(r.phone)}</Text>
                        </View>
                        <View className="flex-row justify-between" style={FIGURES_ROW}>
                          <View style={FIGURE}>
                            <Text variant="caption" color="secondary">
                              {t('corporate.report_rides', { defaultValue: 'Viajes' })}
                            </Text>
                            <Text variant="bodySmall">{r.total_rides}</Text>
                          </View>
                          <View style={figureAtEnd === FIGURE ? FIGURE : { ...FIGURE, alignItems: 'center' }}>
                            <Text variant="caption" color="secondary">
                              {t('corporate.report_total', { defaultValue: 'Total' })}
                            </Text>
                            <Text variant="bodySmall" className="font-medium">{formatTRC(r.total_spent_trc)}</Text>
                          </View>
                          <View style={figureAtEnd}>
                            <Text variant="caption" color="secondary">
                              {t('corporate.report_avg', { defaultValue: 'Promedio' })}
                            </Text>
                            <Text variant="bodySmall">{formatTRC(r.avg_fare_trc)}</Text>
                          </View>
                        </View>
                      </Card>
                    ))
                  )}
                </View>
              )}
            </>
          )}
        </Card>
        );
      })}

      {/* The country of the card (TG-491) */}
      <BottomSheet avoidKeyboard visible={choosingCountry} onClose={() => setChoosingCountry(false)}>
        <CardCountryPicker
          value={cardCountry}
          onChoose={(code) => { chooseCardCountry(code); setCountryMissing(false); setChoosingCountry(false); }}
          onCancel={() => setChoosingCountry(false)}
        />
      </BottomSheet>

      {/* Add employee bottom sheet */}
      <BottomSheet avoidKeyboard visible={addSheetVisible} onClose={() => setAddSheetVisible(false)}>
        <Text className="text-lg font-bold mb-4">
          {t('corporate.add_employee', { defaultValue: 'Agregar empleado' })}
        </Text>

        <Input
          label={t('corporate.employee_phone', { defaultValue: 'Teléfono del empleado' })}
          placeholder={t('common:contact_sheet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
          value={newPhone}
          onChangeText={setNewPhone}
          keyboardType="phone-pad"
        />

        <Text variant="bodySmall" color="secondary" className="mt-3 mb-2">
          {t('corporate.employee_role', { defaultValue: 'Rol' })}
        </Text>
        <View className="flex-row gap-2">
          {(['employee', 'admin'] as const).map((role) => (
            <Pressable
              key={role}
              onPress={() => setNewRole(role)}
              className={`flex-1 py-2 rounded-lg border items-center ${
                newRole === role
                  ? 'bg-primary-500/10 border-primary-500'
                  : 'bg-neutral-50 dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
              }`}
              accessibilityRole="radio"
              accessibilityState={{ selected: newRole === role }}
            >
              <Text variant="bodySmall" color={newRole === role ? 'accent' : 'secondary'}>
                {roleName(role)}
              </Text>
            </Pressable>
          ))}
        </View>

        <View className="mt-4">
          <Button
            title={t('corporate.add_employee', { defaultValue: 'Agregar empleado' })}
            variant="primary"
            size="lg"
            fullWidth
            loading={addingEmployee}
            disabled={addingEmployee || !newPhone.trim()}
            onPress={handleAddEmployee}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** A request the server has, shown until the status read catches up (TG-273). */
function ConfirmedRequest({ outcome, statusUnavailable, onRefresh }: {
  outcome: CorporateRequestOutcome;
  statusUnavailable: boolean;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('rider');
  const title = outcome.status === 'approved'
    ? t('corporate.result_title_approved')
    : outcome.status === 'rejected'
      ? t('corporate.result_title_rejected')
      : t('corporate.result_title_pending');
  const desc = outcome.status === 'approved'
    ? t('corporate.result_approved_desc')
    : outcome.status === 'rejected'
      ? t('corporate.result_rejected_desc')
      : t('corporate.result_pending_desc');
  const note = outcome.kind === 'conflict'
    ? t('corporate.result_conflict_note')
    : outcome.kind === 'recovered'
      ? t('corporate.result_recovered_note')
      : null;
  return (
    <Card variant="outlined" padding="lg" className="mt-6">
      <Text variant="h4" className="mb-2">{title}</Text>
      {outcome.name && (
        <Text variant="body" className="mb-2">{t('corporate.result_name', { name: outcome.name })}</Text>
      )}
      {note && <Text variant="bodySmall" color="secondary" className="mb-2">{note}</Text>}
      <Text variant="bodySmall" color="secondary" className="mb-3">{desc}</Text>
      {statusUnavailable && (
        <Text variant="bodySmall" color="secondary" className="mb-3">{t('corporate.result_status_unavailable')}</Text>
      )}
      <Button title={t('corporate.result_refresh')} variant="outline" size="sm" onPress={onRefresh} />
    </Card>
  );
}
