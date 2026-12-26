'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { RecordRides } from '@/components/panel/RecordRides';
import { RecordWalletEntries } from '@/components/panel/RecordWalletEntries';

import { useParams, useRouter } from 'next/navigation';
import {
  AppError,
  adminService,
  onboardingService,
  vehicleReviewService,
  DOC_REJECTION_PRESETS,
  VEHICLES_UNAVAILABLE,
  type VehicleReviewCard as VehicleCard,
} from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { AdjustWalletModal, type WalletAccountType } from '@/components/ui/AdjustWalletModal';
import { DeletePendingAccountModal } from '@/components/ui/DeletePendingAccountModal';
import { formatCUP, formatTRC, getErrorMessage, requiredDocumentTypes, verifiedRequiredDocuments } from '@tricigo/utils';
import type {
  DriverProfile,
  DriverContract,
  DriverDocument,
  DriverScoreEvent,
  Vehicle,
  DriverStatus,
  SelfieCheck,
  ReviewTagSummaryItem,
  ReviewSummary,
} from '@tricigo/types';
import { AccountHistoryCard, AccountStoppedNotice, lastDecision, useAccountHistory } from '@/components/accounts/AccountHistory';
import { OpenRidesNotice, useOpenRides } from '@/components/accounts/OpenRides';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { personLabel } from '@/components/data/PersonCell';
import { useOncePerWindow } from '@/hooks/useOncePerWindow';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { isReasonValid } from '@/lib/actionReason';
import { formatAdminDate } from '@/lib/formatDate';
import {
  DOC_TYPE_LABEL, REVIEW_TAG_LABEL, RISK_LEVEL_LABEL, SCORE_EVENT_LABEL, SELFIE_STATUS_LABEL, VEHICLE_TYPE_LABEL,
  labelFor, municipalityLabel, provinceLabel,
} from '@/lib/labels';
import { CargoOnlyBadge } from '@/components/ui/CargoOnlyBadge';
import { usePanelCan } from '@/lib/usePanelCan';
import { opsErrorMessage } from '@/lib/opsErrors';
import { approvalToast } from '@/lib/approvalBonus';
import { RecordRating, RecordLastRide, RecordDocumentSummary } from '@/components/panel/RecordPersonSummary';
import { RecordSectionState } from '@/components/panel/RecordSectionState';
import { DriverDetailReadOnly } from '@/components/panel/DriverDetailReadOnly';
import { VehicleReviewCard, useVehicleDocumentUrls } from '@/components/vehicles/VehicleReviewCard';
import {
  ArrowLeft,
  ChevronDown,
  FileText,
  Car,
  Bike,
  Package,
  Star,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
  Download,
  Shield,
  TrendingUp,
  TrendingDown,
  Phone,
  Mail,
  MapPin,
  Calendar,
  Upload,
} from 'lucide-react';

type DriverWallet = {
  balance: number;
  held_balance: number;
  is_active: boolean;
  is_frozen: boolean;
  frozen_reason: string | null;
};

type DriverDetail = {
  profile: DriverProfile & { users: { full_name: string; phone: string; email: string | null; is_active?: boolean } };
  vehicle: Vehicle | null;
  wallet: DriverWallet | null;
  documents: DriverDocument[];
  scoreEvents: DriverScoreEvent[];
  documentsUnavailable: boolean;
  documentsIncomplete: boolean;
  scoreEventsUnavailable: boolean;
};

/**
 * Every vehicle of the driver (00745, ops_vehicles), or why they could not be read. 'unavailable':
 * 00745 is not applied yet, so the page shows the single "Vehículo" card as before.
 */
type DriverVehicles =
  | { status: 'ready'; cards: VehicleCard[] }
  | { status: 'unavailable' }
  | { status: 'error' };

/**
 * The contract section (TG-271): "none" only after a read that succeeded with no row, so a failed
 * read is never shown as a driver without a contract and never offers generation.
 */
type ContractView =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'none' }
  | { status: 'present'; contract: DriverContract };

/** Never throws: the rest of the driver page does not depend on it. */
async function loadDriverVehicles(driverId: string): Promise<DriverVehicles> {
  try {
    return { status: 'ready', cards: await vehicleReviewService.getDriverVehicles(driverId) };
  } catch (err) {
    if (err instanceof AppError && err.code === VEHICLES_UNAVAILABLE) return { status: 'unavailable' };
    return { status: 'error' };
  }
}

// ─── Status visual tokens ─────────────────────────────────────
const STATUS_STYLES: Record<DriverStatus, { dot: string; text: string; bg: string; gradient: string }> = {
  pending_verification: { dot: 'bg-yellow-500', text: 'text-yellow-700 dark:text-yellow-400', bg: 'bg-yellow-50 dark:bg-yellow-500/10', gradient: 'from-yellow-400 to-amber-600' },
  under_review:         { dot: 'bg-blue-500',   text: 'text-blue-700 dark:text-blue-400',   bg: 'bg-blue-50 dark:bg-blue-500/10',   gradient: 'from-blue-400 to-blue-600' },
  approved:             { dot: 'bg-green-500',  text: 'text-green-700 dark:text-green-400',  bg: 'bg-green-50 dark:bg-green-500/10',  gradient: 'from-green-400 to-emerald-600' },
  rejected:             { dot: 'bg-red-500',    text: 'text-red-700 dark:text-red-400',    bg: 'bg-red-50 dark:bg-red-500/10',    gradient: 'from-red-400 to-rose-600' },
  suspended:            { dot: 'bg-orange-500', text: 'text-orange-700', bg: 'bg-orange-50', gradient: 'from-orange-400 to-orange-600' },
};

const STATUS_LABEL_KEY: Record<DriverStatus, string> = {
  pending_verification: 'drivers.status_pending',
  under_review: 'drivers.status_in_review',
  approved: 'drivers.status_approved',
  rejected: 'drivers.status_rejected',
  suspended: 'drivers.status_suspended',
};

function getInitials(name?: string | null): string {
  if (!name) return '?';
  return name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase() ?? '').join('');
}

function vehicleIcon(type?: string) {
  switch (type) {
    case 'auto': return Car;
    case 'moto': case 'triciclo': case 'bicicleta': return Bike;
    default: return Package;
  }
}

function AdminDriverDetailPage() {
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const canReview = can('drivers.review');
  const canMoney = can('money.act');
  const canDeletePending = can('accounts.delete_pending');
  const { showToast } = useToast();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  // ─── State ─────────────────────────────────────────────────
  const [driver, setDriver] = useState<DriverDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [showReasonModal, setShowReasonModal] = useState<'reject' | 'suspend' | null>(null);
  const [reason, setReason] = useState('');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const closeReasonModal = () => { setShowReasonModal(null); setReason(''); };
  const [reapproveOpen, setReapproveOpen] = useState(false);
  const closeReapprove = useCallback(() => setReapproveOpen(false), []);
  const [docUrls, setDocUrls] = useState<Record<string, string>>({});
  const [selfieChecks, setSelfieChecks] = useState<SelfieCheck[]>([]);
  const [verifyingDoc, setVerifyingDoc] = useState<string | null>(null);
  const [churnUnavailable, setChurnUnavailable] = useState(false);
  const [churnLoaded, setChurnLoaded] = useState(false);
  const [churnRisk, setChurnRisk] = useState<{ churn_risk_score: number; risk_level: string; days_since_last_ride: number; earnings_this_week: number } | null>(null);
  const [docNotes, setDocNotes] = useState<Record<string, string>>({});
  // PR-4 chip multi-select state — drives the inline rejection panel.
  // `rejectingDocId` is the document currently being rejected (null when
  // no reject panel is open). `selectedCodes` maps docId → Set of preset
  // codes the admin toggled on.
  const [rejectingDocId, setRejectingDocId] = useState<string | null>(null);
  const [selectedCodes, setSelectedCodes] = useState<Record<string, Set<string>>>({});
  const [topTags, setTopTags] = useState<ReviewTagSummaryItem[]>([]);
  const receiveReviewSummary = useCallback((summary: ReviewSummary) => setTopTags(summary.top_tags ?? []), []);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletAdjusting, setWalletAdjusting] = useState(false);
  const [deleteAccountModalOpen, setDeleteAccountModalOpen] = useState(false);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [contractView, setContractView] = useState<ContractView>({ status: 'loading' });
  const contractReadRef = useRef(0);
  const [generatingContract, setGeneratingContract] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadDocTypeRef = useRef<string | null>(null);
  const [uploadingDocType, setUploadingDocType] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<DriverVehicles | null>(null);
  const [showRemovedVehicles, setShowRemovedVehicles] = useState(false);
  // The same array while the vehicles do not change, so their documents are signed once per load.
  const vehicleCards = vehicles?.status === 'ready' ? vehicles.cards : null;
  const vehicleDocUrls = useVehicleDocumentUrls(vehicleCards);

  const history = useAccountHistory(driver?.profile.user_id);
  const openRides = useOpenRides(driver?.profile.user_id, showReasonModal === 'suspend');

  // ─── Data loading ──────────────────────────────────────────
  // Only the newest read writes the page: one that left before a decision and
  // answers after it would bring the old status back.
  const beginRead = useRequestGuard();
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const isLatest = beginRead();

    (async () => {
      try {
        const [data, checks, vehicleList] = await Promise.all([
          adminService.getDriverDetail(id),
          adminService.getDriverSelfieChecks(id).catch(() => [] as SelfieCheck[]),
          // Tolerates 00745 not being applied yet (the old single vehicle card).
          loadDriverVehicles(id),
        ]);
        if (!cancelled) {
          if (isLatest()) {
            setDriver(data);
            setSelfieChecks(checks);
          }
          setVehicles(vehicleList);
          adminService.getDriverChurnRisk(id).then((risk) => {
            if (!cancelled && isLatest()) { setChurnRisk(risk); setChurnUnavailable(false); setChurnLoaded(true); }
          }).catch(() => { if (!cancelled && isLatest()) { setChurnUnavailable(true); setChurnLoaded(true); } });
        }
      } catch (err) {
        if (!cancelled) setApiError(getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [id, beginRead]);

  // The contract is read on its own, so a failed read leaves the rest of the record usable.
  // Only the newest read writes: a retry answering after a later one cannot bring back an
  // old result. The page remounts per profile (key={id}), so another profile never sees it.
  const loadContract = useCallback(() => {
    if (!id) return;
    const token = ++contractReadRef.current;
    setContractView({ status: 'loading' });
    adminService.getDriverContract(id).then(
      (row) => {
        if (token === contractReadRef.current) setContractView(row ? { status: 'present', contract: row } : { status: 'none' });
      },
      () => {
        if (token === contractReadRef.current) setContractView({ status: 'unavailable' });
      },
    );
  }, [id]);
  useEffect(() => {
    loadContract();
    return () => { contractReadRef.current += 1; };
  }, [loadContract]);

  // Signed URLs for every document, in one request.
  useEffect(() => {
    const documents = driver?.documents ?? [];
    if (!documents.length) return;
    let cancelled = false;
    adminService
      .getDocumentUrls(documents.map((doc) => doc.storage_path))
      .then((byPath) => {
        if (cancelled) return;
        setDocUrls((prev) => {
          const next = { ...prev };
          for (const doc of documents) next[doc.id] = byPath[doc.storage_path] ?? '__error__';
          return next;
        });
      })
      .catch(() => {
        if (cancelled) return;
        setDocUrls((prev) => {
          const next = { ...prev };
          for (const doc of documents) next[doc.id] = '__error__';
          return next;
        });
      });
    return () => {
      cancelled = true;
    };
  }, [driver?.documents]);

  // ─── Handlers ──────────────────────────────────────────────
  const refreshDriver = async () => {
    if (!id) return;
    const isLatest = beginRead();
    const [data, checks, vehicleList] = await Promise.all([
      adminService.getDriverDetail(id),
      adminService.getDriverSelfieChecks(id).catch(() => [] as SelfieCheck[]),
      // Approving a driver approves his vehicle too (00745): read them again with the profile.
      loadDriverVehicles(id),
    ]);
    if (!isLatest()) return;
    setDriver(data);
    setSelfieChecks(checks);
    setVehicles(vehicleList);
    try {
      const risk = await adminService.getDriverChurnRisk(id);
      if (isLatest()) { setChurnRisk(risk); setChurnUnavailable(false); setChurnLoaded(true); }
    } catch { if (isLatest()) { setChurnRisk(null); setChurnUnavailable(true); setChurnLoaded(true); } }
  };

  // After a vehicle decision, or when the server said a vehicle changed meanwhile: the vehicles, and
  // the profile and documents with them. If the profile cannot be read again, the vehicles still are.
  const handleVehicleChanged = async () => {
    if (!id) return;
    try {
      await refreshDriver();
    } catch {
      setVehicles(await loadDriverVehicles(id));
    }
  };

  // The answer of the action is enough to show the new status: waiting for the re-read left the old
  // buttons on the page, and its failure read as the action's.
  const applyStatus = (next: Partial<DriverProfile>) => {
    setDriver((prev) => prev && { ...prev, profile: { ...prev.profile, ...next } });
    history.reload();
    refreshDriver().catch(() => {});
  };

  const handleAdminUploadDoc = (docType: string) => {
    pendingUploadDocTypeRef.current = docType;
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const docType = pendingUploadDocTypeRef.current;
    e.target.value = '';
    if (!file || !docType || !id) return;
    setUploadingDocType(docType);
    try {
      await adminService.uploadDriverDocumentAsAdmin(id, docType, file);
      await refreshDriver();
      showToast('success', t('drivers.doc_uploaded_admin', { defaultValue: 'Foto subida correctamente' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
    } finally {
      setUploadingDocType(null);
      pendingUploadDocTypeRef.current = null;
    }
  };

  const handleVerifyDoc = async (
    documentId: string,
    isVerified: boolean,
    reasonCodes?: string[],
  ) => {
    setVerifyingDoc(documentId);
    try {
      await adminService.verifyDocument(
        documentId,
        isVerified,
        docNotes[documentId]?.trim() || undefined,
        reasonCodes,
      );
      setDocNotes((prev) => ({ ...prev, [documentId]: '' }));
      // Close the reject panel + clear its chip selection on success.
      if (!isVerified) {
        setRejectingDocId(null);
        setSelectedCodes((prev) => {
          const next = { ...prev };
          delete next[documentId];
          return next;
        });
      }
      await refreshDriver();
      showToast('success', isVerified
        ? t('drivers.doc_verified', { defaultValue: 'Documento verificado' })
        : t('drivers.doc_rejected', { defaultValue: 'Documento rechazado' })
      );
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
    } finally {
      setVerifyingDoc(null);
    }
  };

  const toggleRejectCode = (docId: string, code: string) => {
    setSelectedCodes((prev) => {
      const set = new Set(prev[docId] ?? []);
      if (set.has(code)) set.delete(code);
      else set.add(code);
      return { ...prev, [docId]: set };
    });
  };

  const cancelReject = (docId: string) => {
    setRejectingDocId(null);
    setSelectedCodes((prev) => {
      const next = { ...prev };
      delete next[docId];
      return next;
    });
    setDocNotes((prev) => ({ ...prev, [docId]: '' }));
  };

  const handleDownloadContract = async (storagePath: string) => {
    try {
      const url = await adminService.getContractSignedUrl(storagePath);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch {
      showToast('error', t('drivers.contract_download_error', { defaultValue: 'No pudimos descargar el contrato' }));
    }
  };

  const handleGenerateContract = async () => {
    if (!id) return;
    setGeneratingContract(true);
    try {
      const row = await adminService.generateDriverContract(id);
      contractReadRef.current += 1;
      setContractView(row ? { status: 'present', contract: row } : { status: 'unavailable' });
      showToast('success', t('drivers.contract_generated', { defaultValue: 'Contrato generado y enviado por email' }));
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setGeneratingContract(false);
    }
  };

  const adjustOnce = useOncePerWindow(walletModalOpen, `adjust:${driver?.profile.user_id}`);
  const handleAdjustDriverQuota = async (args: { accountType: WalletAccountType; amountCup: number; reason: string }) => {
    const userId = profile?.user_id;
    if (!userId) return;
    setWalletAdjusting(true);
    try {
      const result = await adjustOnce((requestId) => adminService.adjustWallet(userId, args.accountType, args.amountCup, args.reason, requestId));
      const balance = formatTRC(result.new_balance);
      showToast('success', result.repeated
        ? t('admin_ops.adjust_repeated', { balance })
        : t('admin_ops.adjust_success', { balance, defaultValue: 'Saldo ajustado. Nuevo saldo: {{balance}}' }));
      setWalletModalOpen(false);
      // Not waited for: the window can be opened again meanwhile.
      refreshDriver().catch((err) => showToast('error', getErrorMessage(err)));
    } catch (err) {
      showToast('error', getErrorMessage(err));
      // It may be done all the same: what is behind the window has to be the balance of now.
      refreshDriver().catch(() => {});
    } finally {
      setWalletAdjusting(false);
    }
  };

  const handleApprove = async () => {
    if (!id) return;
    // 00491: a driver cannot be approved without a registered active vehicle.
    // Block early with a clear message (the service + DB trigger enforce it too).
    if (!driver?.vehicle) {
      showToast('error', t('drivers.approve_needs_vehicle', {
        defaultValue: 'No se puede aprobar: el conductor no tiene un vehículo registrado. Debe completar el registro del vehículo primero.',
      }));
      return;
    }
    setActionLoading(true);
    try {
      // 00686: a first approval also pays the approval bonus; the toast says what happened to it.
      const { bonus } = await onboardingService.setDriverStatus(id, 'approved', driver.profile.status);
      applyStatus({ status: 'approved' });
      const toast = approvalToast(bonus);
      showToast(
        toast.type,
        t(toast.key, { ...toast.values, defaultValue: toast.defaultValue }),
        toast.type === 'warning' ? 10000 : undefined,
      );
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectOrSuspend = async () => {
    if (!id || !isReasonValid(reason) || !showReasonModal) return;
    setActionLoading(true);
    try {
      await onboardingService.setDriverStatus(
        id,
        showReasonModal === 'reject' ? 'rejected' : 'suspended',
        driver?.profile.status ?? '',
        reason,
      );
      applyStatus(
        showReasonModal === 'reject'
          ? { status: 'rejected' }
          : { status: 'suspended', is_online: false, suspended_at: new Date().toISOString(), suspended_reason: reason.trim() },
      );
      setShowReasonModal(null);
      setReason('');
      showToast('success', showReasonModal === 'reject'
        ? t('drivers.rejected_success', { defaultValue: 'Conductor rechazado' })
        : t('drivers.suspended_success', { defaultValue: 'Conductor suspendido' })
      );
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
    } finally {
      setActionLoading(false);
    }
  };

  // ─── Loading / error states ────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex items-center gap-2 text-ink-subtle">
          <Clock size={16} className="animate-spin" />
          {t('common.loading', { defaultValue: 'Cargando...' })}
        </div>
      </div>
    );
  }

  if (!driver) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-3">
        <AlertTriangle size={32} className="text-ink-subtle" />
        <p className="text-sm text-ink-muted">
          {apiError
            ? t('drivers.error_loading', { defaultValue: 'Error al cargar datos del conductor' })
            : t('drivers.driver_not_found', { defaultValue: 'Conductor no encontrado' })}
        </p>
        <button
          onClick={() => router.push('/drivers')}
          className="text-sm text-primary-700 hover:underline dark:text-primary-400"
        >
          {t('common.back', { defaultValue: 'Volver' })}
        </button>
      </div>
    );
  }

  const { profile, vehicle, wallet, documents, scoreEvents } = driver;
  const status = profile.status as DriverStatus;
  const statusStyle = STATUS_STYLES[status];
  // Approval gates on REQUIRED doc types only, which depend on the vehicle (a
  // bicycle needs no license or registration, TG-4): requiredDocumentTypes in
  // @tricigo/utils, shared with the driver onboarding. `operating_license` (licencia
  // operativa) is OPTIONAL — it renders and can be verified, but never blocks
  // approval. selfie is a manual-review photo (admin compares it to the ID);
  // no biometric gate — the removed face_match_score check is NOT restored.
  const REQUIRED_DOC_TYPES = requiredDocumentTypes(vehicle?.type);
  // Build an ordered list of all doc types to render:
  // required types first (even if no doc yet), then any extras (e.g. operating_license).
  const docsByType = Object.fromEntries(documents.map((d) => [d.document_type, d]));
  const extraDocTypes = documents
    .map((d) => d.document_type)
    .filter((t) => !(REQUIRED_DOC_TYPES as readonly string[]).includes(t));
  const orderedDocTypes = [...REQUIRED_DOC_TYPES, ...extraDocTypes];
  const requiredVerifiedCount = verifiedRequiredDocuments(vehicle, documents).length;
  const allDocsVerified = requiredVerifiedCount === REQUIRED_DOC_TYPES.length;
  // Coming back from a suspension does not go through the document review again: a driver approved
  // before the five were required could never be reinstated. The server never asked for them.
  const reinstating = status === 'suspended';
  const approvable = status === 'under_review' || status === 'pending_verification' || status === 'rejected' || status === 'suspended';
  const missingDocs = REQUIRED_DOC_TYPES.filter((type) => !documents.some((d) => d.document_type === type && d.is_verified));
  const blocked = profile.users.is_active === false;
  const blockedBy = lastDecision(history.entries, 'block_user');
  const VIcon = vehicleIcon(vehicle?.type);
  // 00745: every vehicle, the chosen one first (the server's order); the removed ones are folded.
  const currentVehicles = vehicleCards?.filter((c) => !c.removed_at) ?? [];
  const removedVehicles = vehicleCards?.filter((c) => !!c.removed_at) ?? [];
  // Until 00745 is applied, or when the vehicles could not be read: the single card, as before.
  const showLegacyVehicle = vehicles?.status !== 'ready';

  return (
    <div className="pb-16">
      {/* ─── Top header ──────────────────────────────────── */}
      <header className="mb-6">
        <button
          onClick={() => router.push('/drivers')}
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink transition-colors mb-3"
        >
          <ArrowLeft size={14} />
          {t('drivers.back_to_list', { defaultValue: 'Conductores' })}
        </button>

        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            <div className={`w-14 h-14 rounded-full bg-gradient-to-br ${statusStyle.gradient} flex items-center justify-center text-white text-lg font-semibold shrink-0`}>
              {getInitials(profile.users.full_name)}
            </div>
            <div>
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="text-2xl font-semibold tracking-tight text-ink">
                  {personLabel(profile.user_id, profile.users)}
                </h1>
                <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${statusStyle.bg} ${statusStyle.text}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${statusStyle.dot}`} />
                  {t(STATUS_LABEL_KEY[status])}
                </div>
                {blocked && (
                  <span className="rounded-full bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-700 dark:text-red-400">
                    {t('users.status_blocked')}
                  </span>
                )}
              </div>
              <Link href={`/users/${profile.user_id}`} className="text-sm text-primary-700 hover:underline dark:text-primary-400">
                {t('people.user_record')}
              </Link>
              <p className="text-sm text-ink-muted mt-1 flex items-center gap-1.5 flex-wrap">
                <Phone size={12} />
                {profile.users.phone}
                {profile.users.email && <>
                  <span className="text-ink-subtle">·</span>
                  <Mail size={12} />
                  {profile.users.email}
                </>}
                <span className="text-ink-subtle">·</span>
                <Calendar size={12} />
                {formatAdminDate(profile.created_at)}
              </p>
            </div>
          </div>

          {/* Header actions (TG-140): "Aprobar" is a primary button you can see, with the reason
              it is disabled written next to it; money stays visible; what rejects, suspends or
              deletes the account lives in its own menu. */}
          {(canReview || canMoney || canDeletePending) && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canReview && approvable && (
                <div className="flex flex-col items-end gap-1">
                  <button
                    onClick={reinstating ? () => setReapproveOpen(true) : handleApprove}
                    disabled={actionLoading || (!reinstating && !allDocsVerified)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                  >
                    <CheckCircle2 size={14} />
                    {t(reinstating ? 'drivers.action_reapprove' : 'drivers.action_approve')}
                  </button>
                  {!reinstating && !allDocsVerified && (
                    <span className="text-xs text-ink-muted">
                      {driver.documentsIncomplete ? t('panel_view.not_available') : t('drivers.approve_missing_docs', { done: requiredVerifiedCount, total: REQUIRED_DOC_TYPES.length })}
                    </span>
                  )}
                </div>
              )}
              {canMoney && (
                <button
                  onClick={() => setWalletModalOpen(true)}
                  disabled={actionLoading}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface-elevated px-3 text-sm font-medium text-ink hover:bg-surface-sunken disabled:opacity-40 transition-colors"
                >
                  <span className="text-base leading-none">±</span>
                  {t('admin_ops.adjust_wallet_btn', { defaultValue: 'Ajustar saldo TriciCoin' })}
                </button>
              )}
              <ActionsMenu
                label={t('common.more_actions')}
                items={[
                  ...(canReview && (status === 'under_review' || status === 'pending_verification')
                    ? [{ key: 'reject', label: t('drivers.action_reject', { defaultValue: 'Rechazar conductor' }), icon: <XCircle size={14} />, tone: 'danger' as const, disabled: actionLoading, onSelect: () => setShowReasonModal('reject') }]
                    : []),
                  ...(canReview && status === 'approved'
                    ? [{ key: 'suspend', label: t('drivers.action_suspend', { defaultValue: 'Suspender conductor' }), icon: <AlertTriangle size={14} />, tone: 'warning' as const, disabled: actionLoading, onSelect: () => setShowReasonModal('suspend') }]
                    : []),
                  // Frees the phone for re-registration. The EF re-checks a strict safety gate (refuses if balance/rides).
                  ...(canDeletePending
                    ? [{ key: 'delete', label: t('users.delete_account_btn', { defaultValue: 'Eliminar cuenta' }), icon: <XCircle size={14} />, tone: 'danger' as const, disabled: actionLoading, onSelect: () => setDeleteAccountModalOpen(true) }]
                    : []),
                ]}
              />
            </div>
          )}
        </div>
      </header>

      {reinstating && (
        <AccountStoppedNotice
          title={t('drivers.suspended_notice')}
          at={profile.suspended_at}
          by={lastDecision(history.entries, 'suspend_driver')?.actor_name}
          reason={profile.suspended_reason}
        />
      )}
      {blocked && (
        <AccountStoppedNotice
          title={t('users.blocked_notice')}
          at={blockedBy?.created_at}
          by={blockedBy?.actor_name}
          reason={blockedBy?.reason}
        />
      )}

      <div className="mb-5 grid gap-5 lg:grid-cols-2"><RecordRides id={profile.id} driver refreshKey={driver} /><RecordWalletEntries userId={profile.user_id} driver driverRecord refreshKey={driver} /></div>

      {/* ─── Main grid ───────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* ─── LEFT COLUMN ──────────────────────────────── */}
        <div className="lg:col-span-3 space-y-6">
          {/* Documents */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider">
                {t('drivers.documents_section', { defaultValue: 'Documentos' })}
              </h2>
              <RecordDocumentSummary documents={documents} vehicleType={vehicle?.type} unavailable={driver.documentsUnavailable || driver.documentsIncomplete} retry={() => void refreshDriver()} />
            </div>

            {/* Hidden file input shared by all doc upload buttons */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={handleFileSelected}
            />

            {driver.documentsUnavailable ? <RecordSectionState retry={() => void refreshDriver()} /> : <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {orderedDocTypes.map((docType) => {
                const doc = docsByType[docType];
                const url = doc ? docUrls[doc.id] : undefined;
                const docVerified = doc?.is_verified ?? false;
                const docRejected = doc ? (!doc.is_verified && !!doc.rejection_reason) : false;
                const docMissing = !doc;
                const isUploading = uploadingDocType === docType;

                return (
                  <div
                    key={docType}
                    className={`rounded-lg border p-3 ${
                      docVerified ? 'border-green-200/80 bg-green-50/30 dark:border-green-900 dark:bg-green-500/10' :
                      docRejected ? 'border-red-200/80 bg-red-50/30 dark:border-red-900 dark:bg-red-500/10' :
                      docMissing ? 'border-dashed border-line bg-surface-sunken' :
                      'border-line bg-surface-elevated'
                    }`}
                  >
                    {/* Header */}
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <FileText size={14} className="text-ink-subtle" />
                        <p className="text-sm font-medium text-ink">
                          {labelFor(t, DOC_TYPE_LABEL, docType)}
                        </p>
                      </div>
                      <div className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        docVerified ? 'bg-green-100 dark:bg-green-500/10 text-green-700 dark:text-green-400' :
                        docRejected ? 'bg-red-100 dark:bg-red-500/10 text-red-700 dark:text-red-400' :
                        docMissing ? 'bg-surface-sunken text-ink-muted' :
                        'bg-yellow-100 dark:bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
                      }`}>
                        {docVerified ? <CheckCircle2 size={10} /> : docRejected ? <XCircle size={10} /> : docMissing ? <Upload size={10} /> : <Clock size={10} />}
                        {docVerified ? t('verification.doc_status_verified', { defaultValue: 'Verificado' }) :
                         docRejected ? t('verification.doc_status_rejected', { defaultValue: 'Rechazado' }) :
                         docMissing ? t('verification.doc_status_missing', { defaultValue: 'Sin foto' }) :
                         t('verification.doc_status_pending', { defaultValue: 'Pendiente' })}
                      </div>
                    </div>

                    {docMissing ? (
                      /* Missing doc — upload placeholder */
                      <div className="flex flex-col items-center justify-center gap-2 py-4">
                        <Upload size={20} className="text-ink-subtle" />
                        <span className="text-[11px] text-ink-muted text-center">
                          {t('drivers.doc_not_uploaded', { defaultValue: 'El conductor no subió este documento' })}
                        </span>
                        {canReview && (
                          <button
                            onClick={() => handleAdminUploadDoc(docType)}
                            disabled={isUploading}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium bg-primary-500 text-black hover:bg-primary-400 disabled:opacity-50 transition-colors"
                          >
                            {isUploading
                              ? <><Clock size={11} className="animate-spin" /> {t('common.uploading', { defaultValue: 'Subiendo…' })}</>
                              : <><Upload size={11} /> {t('drivers.upload_for_driver', { defaultValue: 'Subir foto' })}</>}
                          </button>
                        )}
                      </div>
                    ) : (
                    <div>
                        {/* Preview */}
                        {url && url !== '__error__' && (() => {
                          const isPdf = doc.mime_type === 'application/pdf' || doc.file_name?.endsWith('.pdf');
                          return isPdf ? (
                            <button
                              onClick={() => window.open(url, '_blank')}
                              className="w-full h-28 flex flex-col items-center justify-center bg-surface-sunken border border-line rounded-md mb-2 hover:bg-surface-sunken transition-colors gap-1.5 group"
                            >
                              <FileText size={24} className="text-red-500" />
                              <span className="text-[10px] text-ink-muted font-medium truncate max-w-[90%]">
                                {doc.file_name || 'PDF'}
                              </span>
                              <span className="text-[10px] text-primary-700 dark:text-primary-600 group-hover:underline inline-flex items-center gap-1">
                                {t('drivers.view_document', { defaultValue: 'Ver documento' })}
                                <ExternalLink size={10} />
                              </span>
                            </button>
                          ) : (
                            <a href={url} target="_blank" rel="noopener noreferrer" className="block mb-2">
                              <img
                                src={url}
                                alt={docType}
                                className="w-full h-28 object-cover rounded-md cursor-pointer hover:opacity-80 transition-opacity"
                              />
                            </a>
                          );
                        })()}
                        {url === '__error__' && (
                          <div className="w-full h-28 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-900 rounded-md mb-2 flex items-center justify-center">
                            <span className="text-[10px] text-red-700 dark:text-red-400">{t('verification.doc_load_error', { defaultValue: 'Error cargando' })}</span>
                          </div>
                        )}
                        {!url && (
                          <div className="w-full h-28 bg-surface-sunken rounded-md mb-2 flex items-center justify-center">
                            <Clock size={14} className="text-ink-subtle animate-spin" />
                          </div>
                        )}

                        {/* Meta */}
                        <div className="flex items-center justify-between text-[10px] text-ink-muted mb-2">
                          <span>{formatAdminDate(doc.uploaded_at)}</span>
                          {doc.face_match_score != null && (
                            <span className={`font-medium ${doc.face_match_score >= 0.8 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
                              {Math.round(doc.face_match_score * 100)}%
                            </span>
                          )}
                        </div>

                        {/* Rejection / Verification notes */}
                        {docRejected && doc.rejection_reason && (
                          <div className="px-2 py-1.5 mb-2 rounded bg-red-50 dark:bg-red-500/10 border border-red-100 dark:border-red-900">
                            <p className="text-[10px] text-red-700 dark:text-red-400">{doc.rejection_reason}</p>
                          </div>
                        )}
                        {docVerified && doc.verification_notes && (
                          <div className="px-2 py-1.5 mb-2 rounded bg-green-50 dark:bg-green-500/10 border border-green-100 dark:border-green-900">
                            <p className="text-[10px] text-green-700 dark:text-green-400 italic">{doc.verification_notes}</p>
                          </div>
                        )}

                        {/* Verify/Reject controls */}
                        {canReview && !docVerified && rejectingDocId !== doc.id && (
                          <div className="mt-2 flex gap-1.5">
                            <button
                              onClick={() => handleVerifyDoc(doc.id, true)}
                              disabled={verifyingDoc === doc.id}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-green-700 text-white hover:bg-green-800 disabled:opacity-50 transition-colors"
                            >
                              <CheckCircle2 size={12} />
                              {t('verification.verify_doc', { defaultValue: 'Verificar' })}
                            </button>
                            <button
                              onClick={() => setRejectingDocId(doc.id)}
                              disabled={verifyingDoc === doc.id}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                            >
                              <XCircle size={12} />
                              {t('verification.reject_doc', { defaultValue: 'Rechazar' })}
                            </button>
                          </div>
                        )}

                        {/* Reject panel — multi-select chips + optional note */}
                        {!docVerified && rejectingDocId === doc.id && (
                          <div className="mt-2 space-y-2 rounded-md border border-red-200 bg-red-50/50 p-2 dark:border-red-900 dark:bg-red-500/10">
                            <p className="text-[10px] font-semibold text-red-700 dark:text-red-400 uppercase tracking-wider">
                              {t('verification.reject_pick_reasons', { defaultValue: 'Elige los motivos' })}
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {(DOC_REJECTION_PRESETS[docType] ?? []).map((preset) => {
                                const active = selectedCodes[doc.id]?.has(preset.code) ?? false;
                                return (
                                  <button
                                    key={preset.code}
                                    type="button"
                                    onClick={() => toggleRejectCode(doc.id, preset.code)}
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border transition-colors ${
                                      active
                                        ? 'bg-red-600 text-white border-red-600'
                                        : 'bg-surface-elevated text-red-700 dark:text-red-400 border-red-200 dark:border-red-900 hover:bg-red-100 dark:hover:bg-red-500/20'
                                    }`}
                                  >
                                    {active && <CheckCircle2 size={10} />}
                                    {preset.label_es}
                                  </button>
                                );
                              })}
                            </div>
                            <textarea
                              rows={2}
                              value={docNotes[doc.id] || ''}
                              onChange={(e) => setDocNotes((prev) => ({ ...prev, [doc.id]: e.target.value }))}
                              placeholder={t('verification.reject_note_placeholder', { defaultValue: 'Notas adicionales (opcional)' })}
                              className="w-full border border-line bg-surface text-ink rounded px-2 py-1 text-[11px] focus:outline-none focus:ring-1 focus:ring-red-500 focus:border-red-500"
                            />
                            <div className="flex gap-1.5">
                              <button
                                onClick={() => cancelReject(doc.id)}
                                disabled={verifyingDoc === doc.id}
                                className="flex-1 inline-flex items-center justify-center px-2 py-1 rounded text-[11px] font-medium bg-surface-elevated text-ink-muted border border-line hover:bg-surface-sunken disabled:opacity-50 transition-colors"
                              >
                                {t('common.cancel', { defaultValue: 'Cancelar' })}
                              </button>
                              <button
                                onClick={() => handleVerifyDoc(doc.id, false, Array.from(selectedCodes[doc.id] ?? []))}
                                disabled={
                                  verifyingDoc === doc.id ||
                                  (selectedCodes[doc.id]?.size ?? 0) === 0
                                }
                                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                              >
                                <XCircle size={12} />
                                {t('verification.confirm_reject', { defaultValue: 'Confirmar rechazo' })}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Admin replace: drivers.review only; hidden while the reject panel is open */}
                        {canReview && !docVerified && rejectingDocId !== doc.id && (
                          <button
                            onClick={() => handleAdminUploadDoc(docType)}
                            disabled={isUploading}
                            className="mt-1.5 w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-line text-ink-muted hover:bg-surface-sunken disabled:opacity-50 transition-colors"
                          >
                            {isUploading
                              ? <><Clock size={11} className="animate-spin" /> {t('common.uploading', { defaultValue: 'Subiendo…' })}</>
                              : <><Upload size={11} /> {t('drivers.replace_doc_admin', { defaultValue: 'Reemplazar (admin)' })}</>}
                          </button>
                        )}
                    </div>
                    )}
                  </div>
                );
              })}
            </div>}
          </section>

          {/* Vehicles (00745): each one with its status, its documents and its review */}
          {vehicles && vehicles.status !== 'unavailable' && (
            <section className="bg-surface-elevated rounded-xl border border-line p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider">
                  {t('vehicle_review.section_title')}
                </h2>
                {vehicles.status === 'ready' && (
                  <span className="text-xs text-ink-muted tabular-nums">
                    {t('vehicle_review.section_count', { n: currentVehicles.length })}
                  </span>
                )}
              </div>
              {vehicles.status === 'error' ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 px-3 py-2">
                  <p className="text-xs text-amber-800 dark:text-amber-400">{t('vehicle_review.section_error')}</p>
                  <button
                    type="button"
                    onClick={() => void handleVehicleChanged()}
                    className="rounded-md border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-sunken transition-colors"
                  >
                    {t('vehicle_review.retry')}
                  </button>
                </div>
              ) : currentVehicles.length === 0 && removedVehicles.length === 0 ? (
                <p className="text-sm text-ink-subtle">{t('vehicle_review.section_none')}</p>
              ) : (
                <div className="space-y-3">
                  {currentVehicles.map((card) => (
                    <VehicleReviewCard
                      key={card.id}
                      card={card}
                      urls={vehicleDocUrls}
                      canReview={canReview}
                      showDriver={false}
                      onChanged={handleVehicleChanged}
                    />
                  ))}
                  {removedVehicles.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowRemovedVehicles((v) => !v)}
                        aria-expanded={showRemovedVehicles}
                        className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
                      >
                        <ChevronDown size={14} className={`transition-transform ${showRemovedVehicles ? 'rotate-180' : ''}`} />
                        {t('vehicle_review.section_removed', { n: removedVehicles.length })}
                      </button>
                      {showRemovedVehicles && (
                        <div className="mt-3 space-y-3">
                          {removedVehicles.map((card) => (
                            <VehicleReviewCard
                              key={card.id}
                              card={card}
                              urls={vehicleDocUrls}
                              canReview={canReview}
                              showDriver={false}
                              onChanged={handleVehicleChanged}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Contract (T&C acceptance — 00405) */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
              {t('drivers.contract_section', { defaultValue: 'Contrato de términos y condiciones' })}
            </h2>
            {contractView.status === 'loading' ? (
              <p className="text-xs text-ink-muted">
                {t('drivers.contract_loading', { defaultValue: 'Cargando el contrato…' })}
              </p>
            ) : contractView.status === 'unavailable' ? (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs text-ink-muted">
                  {t('drivers.contract_unavailable', { defaultValue: 'No pudimos leer el contrato. El resto del perfil sigue disponible.' })}
                </p>
                <button
                  onClick={loadContract}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-line text-ink hover:bg-surface-sunken transition-colors"
                >
                  {t('drivers.contract_retry', { defaultValue: 'Reintentar' })}
                </button>
              </div>
            ) : contractView.status === 'present' ? (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-ink inline-flex items-center gap-2">
                    <FileText size={14} className="text-ink-subtle" />
                    {contractView.contract.contract_no}
                  </p>
                  <p className="text-xs text-ink-muted mt-1">
                    {t('drivers.contract_accepted_at', { defaultValue: 'Aceptado' })}: {formatAdminDate(contractView.contract.accepted_at)}
                  </p>
                </div>
                <div className="flex gap-2">
                  {contractView.contract.pdf_es_path && (
                    <button
                      onClick={() => handleDownloadContract(contractView.contract.pdf_es_path!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-500 text-black hover:bg-primary-400 transition-colors"
                    >
                      <Download size={12} />
                      {t('drivers.contract_download_es', { defaultValue: 'Descargar (ES)' })}
                    </button>
                  )}
                  {contractView.contract.pdf_ro_path && (
                    <button
                      onClick={() => handleDownloadContract(contractView.contract.pdf_ro_path!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-line text-ink hover:bg-surface-sunken transition-colors"
                    >
                      <Download size={12} />
                      {t('drivers.contract_download_ro', { defaultValue: 'Descargar (RO)' })}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs text-ink-muted">
                  {t('drivers.contract_missing', { defaultValue: 'Este conductor todavía no tiene contrato generado.' })}
                </p>
                {canReview && (
                  <button
                    onClick={handleGenerateContract}
                    disabled={generatingContract}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-500 text-black hover:bg-primary-400 disabled:opacity-50 transition-colors"
                  >
                    <FileText size={12} />
                    {generatingContract
                      ? t('drivers.contract_generating', { defaultValue: 'Generando…' })
                      : t('drivers.contract_generate', { defaultValue: 'Generar contrato' })}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Selfie Checks */}
          {selfieChecks.length > 0 && (
            <section className="bg-surface-elevated rounded-xl border border-line p-5">
              <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
                {t('verification.selfie_checks', { defaultValue: 'Verificaciones de selfie' })}
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line">
                      <th className="text-left py-2 text-[10px] font-medium text-ink-muted uppercase tracking-wider">{t('drivers.selfie_col_date', { defaultValue: 'Fecha' })}</th>
                      <th className="text-left py-2 text-[10px] font-medium text-ink-muted uppercase tracking-wider">{t('drivers.selfie_col_status', { defaultValue: 'Estado' })}</th>
                      <th className="text-left py-2 text-[10px] font-medium text-ink-muted uppercase tracking-wider">{t('drivers.selfie_col_match', { defaultValue: 'Parecido' })}</th>
                      <th className="text-left py-2 text-[10px] font-medium text-ink-muted uppercase tracking-wider">{t('drivers.selfie_col_liveness', { defaultValue: 'Persona real' })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selfieChecks.map((check) => (
                      <tr key={check.id} className="border-b border-line last:border-0 h-11">
                        <td className="text-sm text-ink-muted">{formatAdminDate(check.requested_at)}</td>
                        <td>
                          <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            check.status === 'passed' ? 'bg-green-100 dark:bg-green-500/10 text-green-700 dark:text-green-400' :
                            check.status === 'failed' ? 'bg-red-100 dark:bg-red-500/10 text-red-700 dark:text-red-400' :
                            check.status === 'processing' ? 'bg-blue-100 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400' :
                            check.status === 'expired' ? 'bg-surface-sunken text-ink-muted' :
                            'bg-yellow-100 dark:bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              check.status === 'passed' ? 'bg-green-500' :
                              check.status === 'failed' ? 'bg-red-500' :
                              check.status === 'processing' ? 'bg-blue-500' :
                              'bg-neutral-400'
                            }`} />
                            {labelFor(t, SELFIE_STATUS_LABEL, check.status)}
                          </span>
                        </td>
                        <td>
                          {check.face_match_score != null ? (
                            <span className={`text-sm font-medium tabular-nums ${check.face_match_score >= 0.8 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
                              {Math.round(check.face_match_score * 100)}%
                            </span>
                          ) : (
                            <span className="text-sm text-ink-subtle">—</span>
                          )}
                        </td>
                        <td>
                          {check.liveness_passed != null ? (
                            check.liveness_passed
                              ? <CheckCircle2 size={14} className="text-green-600" />
                              : <XCircle size={14} className="text-red-600" />
                          ) : (
                            <span className="text-sm text-ink-subtle">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Score history timeline */}
          {scoreEvents.length > 0 && (
            <section className="bg-surface-elevated rounded-xl border border-line p-5">
              <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
                {t('drivers.score_history', { defaultValue: 'Historial de puntuación' })}
              </h2>
              <div className="space-y-1">
                {(showAllEvents ? scoreEvents : scoreEvents.slice(0, 10)).map((evt) => (
                  <div key={evt.id} className="flex items-center gap-3 py-1.5 border-b border-line last:border-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${
                      evt.delta > 0 ? 'bg-green-500' : evt.delta < 0 ? 'bg-red-500' : 'bg-neutral-300'
                    }`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-ink-muted truncate">
                        {labelFor(t, SCORE_EVENT_LABEL, evt.event_type)}
                      </p>
                      <p className="text-[10px] text-ink-subtle">{formatAdminDate(evt.created_at)}</p>
                    </div>
                    <span className={`text-sm font-medium tabular-nums shrink-0 ${
                      evt.delta > 0 ? 'text-green-700 dark:text-green-400' : evt.delta < 0 ? 'text-red-700 dark:text-red-400' : 'text-ink-subtle'
                    }`}>
                      {evt.delta > 0 ? '+' : ''}{Number(evt.delta).toFixed(1)}
                    </span>
                  </div>
                ))}
              </div>
              {scoreEvents.length > 10 && (
                <button
                  onClick={() => setShowAllEvents((v) => !v)}
                  className="mt-2 text-sm text-primary-700 hover:underline dark:text-primary-400"
                >
                  {showAllEvents
                    ? t('common.show_less', { defaultValue: 'Ver menos' })
                    : t('common.show_more', { defaultValue: `Ver ${scoreEvents.length - 10} más` })}
                </button>
              )}
            </section>
          )}
        </div>

        {/* ─── RIGHT COLUMN ─────────────────────────────── */}
        <aside className="lg:col-span-2 space-y-6 lg:sticky lg:top-6 self-start">
          {/* Personal info */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
              {t('drivers.personal_info', { defaultValue: 'Perfil' })}
            </h2>
            <dl className="space-y-2.5">
              <Field icon={Phone} label={t('drivers.label_phone', { defaultValue: 'Teléfono' })} value={profile.users.phone} />
              <Field icon={Mail} label={t('drivers.label_email', { defaultValue: 'Email' })} value={profile.users.email || '—'} />
              {(profile as DriverProfile & { province?: string }).province && (
                <Field icon={MapPin} label={t('drivers.label_province', { defaultValue: 'Provincia' })} value={provinceLabel(t, (profile as DriverProfile & { province?: string }).province)} />
              )}
              {(profile as DriverProfile & { municipality?: string }).municipality && (
                <Field icon={MapPin} label={t('drivers.label_municipality', { defaultValue: 'Municipio' })} value={municipalityLabel(t, (profile as DriverProfile & { municipality?: string }).municipality)} />
              )}
              {(profile as DriverProfile & { address?: string }).address && (
                <Field icon={MapPin} label={t('drivers.label_address', { defaultValue: 'Dirección' })} value={(profile as DriverProfile & { address?: string }).address!} />
              )}
              {(profile as DriverProfile & { identity_number?: string }).identity_number && (
                <Field icon={Shield} label={t('drivers.label_ci', { defaultValue: 'Carné de identidad' })} value={(profile as DriverProfile & { identity_number?: string }).identity_number!} />
              )}
            </dl>

            {/* Top review tags */}
            {topTags.length > 0 && (
              <div className="mt-4 pt-4 border-t border-line">
                <p className="text-[10px] text-ink-muted uppercase tracking-wider mb-2">
                  {t('drivers.top_review_tags', { defaultValue: 'Etiquetas de reseñas más frecuentes' })}
                </p>
                <div className="flex flex-wrap gap-1">
                  {topTags.slice(0, 5).map((tag) => (
                    <span
                      key={tag.tag_key}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-sunken text-[10px] text-ink-muted"
                    >
                      {labelFor(t, REVIEW_TAG_LABEL, tag.tag_key)}
                      <span className="text-ink-subtle">{tag.count}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Vehicle: the one he works with, while the "Vehículos" section is not available (00745) */}
          {showLegacyVehicle && vehicle && (
            <section className="bg-surface-elevated rounded-xl border border-line p-5">
              <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
                {t('drivers.vehicle_section', { defaultValue: 'Vehículo' })}
              </h2>
              <div className="flex items-center gap-3 mb-3 pb-3 border-b border-line">
                <div className="w-10 h-10 rounded-lg bg-primary-50 flex items-center justify-center">
                  <VIcon size={20} className="text-primary-600" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-ink capitalize">
                    {labelFor(t, VEHICLE_TYPE_LABEL, vehicle.type)}
                  </p>
                  <p className="text-xs text-ink-muted">{vehicle.make} {vehicle.model}</p>
                </div>
              </div>
              <dl className="space-y-2.5">
                {vehicle.type !== 'bicicleta' && <Field label={t('drivers.label_year', { defaultValue: 'Año' })} value={String(vehicle.year)} />}
                <Field label={t('drivers.label_color', { defaultValue: 'Color' })} value={vehicle.color} />
                {vehicle.type !== 'bicicleta' && (
                  <>
                    <Field label={t('drivers.label_plate', { defaultValue: 'Placa' })} value={vehicle.plate_number} mono />
                    <Field label={t('drivers.label_capacity', { defaultValue: 'Capacidad' })} value={`${vehicle.capacity} ${t('drivers.passengers', { defaultValue: 'pasajeros' })}`} />
                  </>
                )}
              </dl>
              {driver.profile.cargo_only && <div className="mt-3"><CargoOnlyBadge /></div>}
              {vehicle.accepts_cargo && (
                <div className="mt-3 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-medium bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-900">
                  <Package size={10} />
                  {t('drivers.accepts_cargo', { defaultValue: 'Acepta carga' })} · {vehicle.max_cargo_weight_kg ?? '?'}kg
                </div>
              )}
            </section>
          )}

          {/* Metrics */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
              {t('drivers.metrics', { defaultValue: 'Métricas' })}
            </h2>
            <div className="grid grid-cols-3 gap-3">
              <Metric
                label={t('drivers.label_rating', { defaultValue: 'Calificación' })}
                value={<RecordRating userId={profile.user_id} onSummary={receiveReviewSummary} />}
                icon={<Star size={12} className="fill-amber-500 text-amber-500" />}
              />
              <Metric
                label={t('drivers.label_completed_rides', { defaultValue: 'Viajes' })}
                value={String(profile.total_rides_completed)}
              />
              <Metric
                label={t('drivers.acceptance_rate', { defaultValue: 'Aceptación' })}
                value={profile.acceptance_rate == null ? '—' : `${Number(profile.acceptance_rate).toFixed(0)}%`}
              />
            </div>
            {/* Match score mini */}
            <div className="mt-3 pt-3 border-t border-line">
              <div className="flex items-center justify-between">
                <span className="text-xs text-ink-subtle">{t('drivers.match_score', { defaultValue: 'Puntaje para recibir ofertas' })}</span>
                <span className={`text-sm font-semibold tabular-nums ${
                  Number(profile.match_score ?? 50) >= 70 ? 'text-green-700 dark:text-green-400' :
                  Number(profile.match_score ?? 50) >= 40 ? 'text-yellow-800 dark:text-amber-400' : 'text-red-700 dark:text-red-400'
                }`}>
                  {Number(profile.match_score ?? 50).toFixed(1)}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full bg-surface-sunken rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    Number(profile.match_score ?? 50) >= 70 ? 'bg-green-500' :
                    Number(profile.match_score ?? 50) >= 40 ? 'bg-yellow-500' : 'bg-red-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, Number(profile.match_score ?? 50)))}%` }}
                />
              </div>
              <p className="text-[10px] text-ink-subtle mt-1.5">
                {profile.total_rides_offered ?? 0} {t('drivers.rides_offered', { defaultValue: 'viajes ofrecidos' })}
              </p>
            </div>
          </section>

          {/* Work wallet (tricicoin) — the LIVE balance the "Ajustar saldo TC"
              button tops up. Surfaced so the admin doesn't adjust blind. */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
              {t('drivers.work_wallet', { defaultValue: 'Saldo de trabajo (TriciCoin)' })}
            </h2>
            {wallet ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-ink-muted">{t('drivers.wallet_balance', { defaultValue: 'Disponible' })}</span>
                  <span className="text-xl font-bold text-primary-500 tabular-nums">{formatTRC(wallet.balance)}</span>
                </div>
                {wallet.held_balance > 0 && (
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-ink-muted">{t('drivers.wallet_held', { defaultValue: 'Retenido' })}</span>
                    <span className="text-sm font-semibold text-ink tabular-nums">{formatTRC(wallet.held_balance)}</span>
                  </div>
                )}
                {wallet.is_frozen && (
                  <div className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-900 px-3 py-2">
                    <p className="text-xs font-semibold text-red-700 dark:text-red-400">
                      {t('drivers.wallet_frozen', { defaultValue: 'Billetera congelada' })}
                    </p>
                    {wallet.frozen_reason && (
                      <p className="text-[11px] text-red-700 dark:text-red-400 mt-0.5">{wallet.frozen_reason}</p>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-ink-subtle">{t('drivers.no_work_wallet', { defaultValue: 'Sin billetera de trabajo todavía' })}</p>
            )}
          </section>

          {/* Churn Risk */}
          {churnRisk && (
            <section className={`rounded-xl border p-4 ${
              churnRisk.risk_level === 'high' ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-900' :
              churnRisk.risk_level === 'medium' ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-900' :
              'bg-green-50 dark:bg-green-500/10 border-green-200 dark:border-green-900'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {churnRisk.risk_level === 'high' ? <TrendingDown size={14} className="text-red-600" /> : <TrendingUp size={14} className={churnRisk.risk_level === 'medium' ? 'text-amber-600' : 'text-green-600'} />}
                  <h3 className="text-xs font-medium uppercase tracking-wider text-ink-muted">
                    {t('drivers.churn_risk', { defaultValue: 'Riesgo de abandono' })}
                  </h3>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  churnRisk.risk_level === 'high' ? 'bg-red-100 dark:bg-red-500/10 text-red-700 dark:text-red-400' :
                  churnRisk.risk_level === 'medium' ? 'bg-amber-100 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400' :
                  'bg-green-100 dark:bg-green-500/10 text-green-700 dark:text-green-400'
                }`}>
                  {labelFor(t, RISK_LEVEL_LABEL, churnRisk.risk_level).toUpperCase()}
                </span>
              </div>
              <div className="flex items-baseline gap-1 mb-1">
                <span className="text-2xl font-bold text-ink tabular-nums">{churnRisk.churn_risk_score}</span>
                <span className="text-xs text-ink-subtle">/100</span>
              </div>
              <p className="text-xs text-ink-muted">
                {churnRisk.earnings_this_week > 0 && <> · {formatCUP(churnRisk.earnings_this_week)} esta semana</>}
              </p>
            </section>
          )}

          {!churnRisk && <section><h3>{t('drivers.churn_risk')}</h3>{churnUnavailable || !churnLoaded ? <RecordSectionState loading={!churnLoaded} retry={() => void refreshDriver()} /> : <p>{t('records.no_churn')}</p>}</section>}
          <section><h3>{t('records.last_ride')}</h3><RecordLastRide driverId={profile.id} /></section>
          {driver.scoreEventsUnavailable && <section><h3>{t('panel_view.driver_score_events')}</h3><RecordSectionState retry={() => void refreshDriver()} /></section>}
          {showLegacyVehicle && <section><h3>{t('records.duplicate_plate')}</h3><RecordSectionState /></section>}
          {/* Financial */}
          <section className="bg-surface-elevated rounded-xl border border-line p-5">
            <h2 className="text-xs font-medium text-ink-muted uppercase tracking-wider mb-3">
              {t('drivers.financial_eligibility', { defaultValue: 'Estado financiero' })}
            </h2>
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                profile.is_financially_eligible !== false
                  ? 'bg-green-50 dark:bg-green-500/10 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-900'
                  : 'bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900'
              }`}>
                {profile.is_financially_eligible !== false
                  ? <><CheckCircle2 size={11} /> {t('drivers.eligible', { defaultValue: 'Elegible' })}</>
                  : <><XCircle size={11} /> {t('drivers.not_eligible', { defaultValue: 'No elegible' })}</>}
              </span>
            </div>
            {profile.negative_balance_since && (
              <p className="text-[11px] text-ink-subtle mt-2">
                {t('drivers.negative_balance_since', { defaultValue: 'Balance negativo desde' })} {formatAdminDate(profile.negative_balance_since)}
              </p>
            )}
          </section>

          <AccountHistoryCard entries={history.entries} />
        </aside>
      </div>

      {/* ─── Reason modal ──────────────────────────────── */}
      <AdminDialog
        open={showReasonModal !== null}
        size="lg"
        title={showReasonModal === 'reject'
          ? t('drivers.reject_reason_title', { defaultValue: 'Rechazar conductor' })
          : t('drivers.suspend_reason_title', { defaultValue: 'Suspender conductor' })}
        description={showReasonModal === 'reject'
          ? t('drivers.reject_helper', { defaultValue: 'Explica al conductor por qué su solicitud fue rechazada.' })
          : t('drivers.suspend_helper', { defaultValue: 'Esta acción tiene consecuencias importantes. Revisa antes de continuar.' })}
        onClose={closeReasonModal}
        busy={actionLoading}
        initialFocus={reasonRef}
        actions={
          <>
            <DialogButton onClick={closeReasonModal} disabled={actionLoading}>
              {t('common.cancel', { defaultValue: 'Cancelar' })}
            </DialogButton>
            <DialogButton
              tone={showReasonModal === 'reject' ? 'danger' : 'warning'}
              onClick={handleRejectOrSuspend}
              disabled={!isReasonValid(reason) || actionLoading}
            >
              {actionLoading
                ? t('common.processing', { defaultValue: 'Procesando...' })
                : showReasonModal === 'reject'
                  ? t('drivers.action_reject', { defaultValue: 'Rechazar' })
                  : t('drivers.action_suspend', { defaultValue: 'Suspender' })}
            </DialogButton>
          </>
        }
      >
        {showReasonModal === 'suspend' && (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-400">
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              {t('drivers.suspend_warning_title', { defaultValue: 'Al suspender este conductor' })}
            </p>
            <ul className="ml-5 list-disc space-y-1 text-xs">
              {/* What ops_set_driver_status does (00672, 00691), and no more. */}
              <li>{t('drivers.suspend_effect_offline')}</li>
              <li>{t('drivers.suspend_effect_ride')}</li>
              <li>{t('drivers.suspend_effect_wallet')}</li>
              <li>{t('drivers.suspend_effect_undo')}</li>
            </ul>
          </div>
        )}
        {showReasonModal === 'suspend' && <OpenRidesNotice result={openRides} />}

        <textarea
          ref={reasonRef}
          className="w-full rounded-lg border border-line-strong bg-surface p-3 text-base text-ink placeholder:text-ink-subtle sm:text-sm"
          rows={4}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('drivers.explain_reason_placeholder', { defaultValue: 'Explica el motivo...' })}
          aria-label={t('drivers.explain_reason_placeholder')}
          aria-describedby="driver-reason-hint"
        />
        {/* Both decisions send the reason: driver_rejected (00822) and driver_suspended, and the app shows it. */}
        <p id="driver-reason-hint" className="mt-2 text-xs text-ink-muted">
          {t('drivers.reason_read_by_driver')}
        </p>
      </AdminDialog>

      <AdminConfirmModal
        open={reapproveOpen}
        title={t('drivers.reapprove_title', { name: profile.users.full_name || '' })}
        message={[
          t('drivers.reapprove_message'),
          missingDocs.length > 0
            ? t('drivers.reapprove_missing_docs', { docs: missingDocs.map((type) => labelFor(t, DOC_TYPE_LABEL, type)).join(', ') })
            : '',
        ].filter(Boolean).join(' ')}
        confirmLabel={t('drivers.action_reapprove')}
        cancelLabel={t('common.cancel')}
        variant="warning"
        onConfirm={async () => {
          await handleApprove();
          setReapproveOpen(false);
        }}
        onCancel={closeReapprove}
      />

      {/* BUG-276: Adjust Wallet Modal — single-wallet model.
          Default to `tricicoin` (Cuota de trabajo) so admin top-ups land
          where the driver actually needs them: the commission balance
          checked by accept_ride. Crediting driver_cash was useless for
          unblocking drivers from accepting rides. */}
      <AdjustWalletModal
        open={walletModalOpen}
        userName={profile.users.full_name || profile.user_id}
        isDriver={true}
        defaultAccountType="tricicoin"
        loading={walletAdjusting}
        onCancel={() => setWalletModalOpen(false)}
        onConfirm={handleAdjustDriverQuota}
      />

      {/* Delete pending/empty account (frees phone for re-registration) */}
      <DeletePendingAccountModal
        open={deleteAccountModalOpen}
        userId={profile.user_id}
        userName={profile.users.full_name || profile.users.phone}
        onClose={() => setDeleteAccountModalOpen(false)}
        onDeleted={() => { setDeleteAccountModalOpen(false); router.push('/drivers'); }}
      />
    </div>
  );
}

// ─── Reusable helpers (internal) ───────────────────────────────
function Field({
  icon: Icon,
  label,
  value,
  mono,
}: {
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-xs text-ink-subtle flex items-center gap-1.5 shrink-0 pt-0.5">
        {Icon && <Icon size={11} className="text-ink-subtle" />}
        {label}
      </dt>
      <dd className={`text-sm text-ink text-right ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function Metric({ label, value, icon }: { label: string; value: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="text-center">
      <div className="flex items-center justify-center gap-1 text-lg font-bold text-ink tabular-nums">
        {icon}
        {value}
      </div>
      <div className="text-[10px] text-ink-subtle mt-0.5">{label}</div>
    </div>
  );
}

/**
 * Roles with `detail.full` (admins and the operator) get the full page above, with each action
 * behind its own capability; marketing gets the read-only view (00663), which reads only the
 * panel views. The role picks which component mounts, so the hooks of each never change.
 */
export default function DriverDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can, ready } = usePanelCan();
  if (!ready) return null;
  return can('detail.full') ? <AdminDriverDetailPage key={id} /> : <DriverDetailReadOnly key={id} driverId={id} />;
}
