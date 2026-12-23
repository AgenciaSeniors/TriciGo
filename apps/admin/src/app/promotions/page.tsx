'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Ticket, Plus, X } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { promotionService, notificationService, PushBatchError } from '@tricigo/api';
import type { Promotion, PromotionType } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { havanaLocalToUtcIso, utcIsoToHavanaLocal } from '@tricigo/utils/date';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { NotifyAllModal } from '@/components/ui/NotifyAllModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { fetchPageWithLookahead } from '@/components/data/fetchPageWithLookahead';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { contentWindow } from '@/lib/contentWindow';
import { formatAdminDate } from '@/lib/formatDate';
import { usePanelCan } from '@/lib/usePanelCan';

type FormState = {
  code: string;
  type: PromotionType;
  discount_percent: number;
  discount_fixed_cup: number;
  max_uses: string;
  is_active: boolean;
  valid_from: string;
  valid_until: string;
  title_es: string;
  body_es: string;
  image_url: string;
  notify_on_publish: boolean;
  first_ride_only: boolean;
  is_public: boolean;
  grant_only: boolean;
};

const emptyForm: FormState = {
  code: '',
  type: 'percentage_discount',
  discount_percent: 10,
  discount_fixed_cup: 0,
  max_uses: '',
  is_active: false,
  valid_from: '',
  valid_until: '',
  title_es: '',
  body_es: '',
  image_url: '',
  notify_on_publish: false,
  first_ride_only: false,
  is_public: true,
  grant_only: false,
};

const PAGE_SIZE = 20;

// The datetime-local fields are Havana wall-clock time, whatever the browser's time zone.
// Before, the form showed the stored UTC time and saved what it showed in the browser's zone,
// so every untouched save moved the date 4-5 hours later.
function isoToInput(iso: string | null): string {
  if (!iso) return '';
  return utcIsoToHavanaLocal(iso);
}

/** Null when empty or not 'YYYY-MM-DDTHH:mm' (havanaLocalToUtcIso throws on anything else). */
function inputToIso(value: string): string | null {
  if (!value) return null;
  try {
    return havanaLocalToUtcIso(value);
  } catch {
    return null;
  }
}

// promotionService.approve matched nothing: the promotion was edited (a new revision) or
// switched on by someone else after this list loaded it (00642).
function promotionChanged(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === 'PROMOTION_CHANGED';
}

// The Sidebar listens for this and recounts its "waiting for approval" dot right away.
function announcePromotionsChanged() {
  window.dispatchEvent(new Event('tricigo:promotions-changed'));
}

/**
 * A push to everyone only makes sense for a promotion everyone can use now. A private code
 * (influencer, partner, apology coupon) must never be broadcast.
 */
function canAnnounce(p: Promotion): boolean {
  return isBroadcastable(p) && contentWindow(p.valid_from, p.valid_until) === 'open';
}

/** The apps do not list a promotion without uses left either (get_active_promotions). */
function isBroadcastable(p: Promotion): boolean {
  const usedUp = p.max_uses != null && p.current_uses >= p.max_uses;
  return p.is_active && p.is_public !== false && !p.grant_only && !usedUp;
}

export default function PromotionsAdminPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const [items, setItems] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  // One request per Save (R1-01 of #2023): the ref stops the second click before React renders.
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({ ...emptyForm });
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });
  const [deleteModalId, setDeleteModalId] = useState<string | null>(null);
  const [notifyTarget, setNotifyTarget] = useState<{ item: Promotion; justPublished: boolean } | null>(null);
  // 00666: marketing runs promotions like an admin (create active, activate, pause, edit live,
  // notify). The server still refuses deleting a used one (promo_delete_blocked), and its Spanish
  // message reaches the toast through getErrorMessage. The pending-approval count stays admin-only:
  // only drafts saved before 00666 can be pending.
  const { can } = usePanelCan();
  // Marketing and admins write promotions; only admins see what waits for approval (00668).
  const canWrite = can('promotions.write');
  const canApprove = can('promotions.approve');
  const [pendingCount, setPendingCount] = useState(0);

  const typeLabel = useCallback(
    (type: PromotionType) =>
      type === 'percentage_discount'
        ? t('promotions.type_percentage', { defaultValue: 'Descuento %' })
        : type === 'fixed_discount'
          ? t('promotions.type_fixed', { defaultValue: 'Descuento fijo' })
          : t('promotions.type_bonus', { defaultValue: 'Bono % (descuento en viaje)' }),
    [t],
  );

  const discountLabel = useCallback((p: Promotion) => {
    if (p.type === 'fixed_discount') return `−${p.discount_fixed_cup ?? 0} CUP`;
    // bonus_credit is computed server-side EXACTLY like percentage_discount
    // (validate_promo_code + rides trigger read discount_percent) — it never
    // credits the wallet. The old "+X CUP" rendering was misleading.
    return `${p.discount_percent ?? 0}%`;
  }, []);

  const beginRequest = useRequestGuard();
  const loadItems = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const [result, pending] = await Promise.all([
        fetchPageWithLookahead(promotionService.getAll, page, PAGE_SIZE),
        canApprove ? promotionService.countPendingApproval() : null,
      ]);
      if (!isLatest()) return;
      setItems(result.rows);
      setHasMore(result.hasMore);
      if (pending !== null) setPendingCount(pending);
    } catch (err) {
      if (!isLatest()) return;
      setItems([]);
      setHasMore(false);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginRequest, page, canApprove]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const resetForm = () => {
    setForm({ ...emptyForm });
    setEditingId(null);
    setShowForm(false);
  };

  // "Notificar al publicar" does not send by itself: activating opens the same confirmation as
  // "Notificar ahora", with how many people it reaches.
  const offerNotifyOnPublish = useCallback((p: Promotion) => {
    if (!isBroadcastable(p) || !p.notify_on_publish || p.notified_at) return;
    if (canAnnounce(p)) {
      setNotifyTarget({ item: p, justPublished: true });
    } else if (contentWindow(p.valid_from, p.valid_until) === 'upcoming') {
      showToast('warning', t('audience_confirm.starts_later', {
        defaultValue: 'Todavía no empieza, así que ahora no se avisa a nadie. Desde el {{when}} puedes hacerlo con «Notificar ahora».',
        when: formatAdminDate(p.valid_from),
      }), 8000);
    }
  }, [showToast, t]);

  /**
   * Reject the input combinations that silently produced a dead code.
   * `max_uses: 0` is the nastiest one: the promo saves fine, shows as
   * "Activa", and every redemption fails with `max_uses` because
   * validate_promo_code checks `current_uses >= max_uses` → 0 >= 0.
   */
  const validateForm = (): string | null => {
    if (!form.code.trim()) {
      return t('promotions.error_code_required', { defaultValue: 'El código es obligatorio' });
    }
    if (form.type === 'fixed_discount') {
      if (!Number.isFinite(form.discount_fixed_cup) || form.discount_fixed_cup <= 0) {
        return t('promotions.error_amount_range', {
          defaultValue: 'El monto del descuento debe ser mayor a 0 CUP',
        });
      }
    } else if (
      !Number.isFinite(form.discount_percent) ||
      form.discount_percent <= 0 ||
      form.discount_percent > 100
    ) {
      return t('promotions.error_percent_range', {
        defaultValue: 'El descuento debe estar entre 1 % y 100 %',
      });
    }
    if (form.max_uses.trim()) {
      const n = Number(form.max_uses);
      if (!Number.isFinite(n) || n < 1) {
        return t('promotions.error_max_uses_range', {
          defaultValue: 'Los usos máximos deben ser 1 o más (déjalo vacío para ilimitado)',
        });
      }
    }
    const from = inputToIso(form.valid_from);
    const until = inputToIso(form.valid_until);
    if (from && until && new Date(until) <= new Date(from)) {
      return t('promotions.error_window', {
        defaultValue: 'La fecha "vigente hasta" debe ser posterior a "vigente desde"',
      });
    }
    if (until && new Date(until) <= new Date() && form.is_active) {
      return t('promotions.error_window_past', {
        defaultValue: 'La fecha "vigente hasta" ya pasó — el código nacería vencido',
      });
    }
    return null;
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    const invalid = validateForm();
    if (invalid) {
      showToast('error', invalid);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      // bonus_credit is percentage-based server-side (validate_promo_code and
      // the rides trigger read discount_percent for it) — only fixed_discount
      // uses the CUP amount. Saving bonus_credit into discount_fixed_cup
      // produced promos that validated with a 0 discount.
      const isPct = form.type !== 'fixed_discount';
      const base = {
        code: form.code.trim().toUpperCase(),
        type: form.type,
        discount_percent: isPct ? Number(form.discount_percent) || 0 : null,
        discount_fixed_cup: isPct ? null : Number(form.discount_fixed_cup) || 0,
        max_uses: form.max_uses.trim() ? Number(form.max_uses) : null,
        valid_from: inputToIso(form.valid_from) ?? new Date().toISOString(),
        valid_until: inputToIso(form.valid_until),
        title_es: form.title_es.trim() || null,
        body_es: form.body_es.trim() || null,
        image_url: form.image_url.trim() || null,
        // An apology coupon is always private and valid beyond the first ride (00674).
        notify_on_publish: form.is_public && !form.grant_only ? form.notify_on_publish : false,
        first_ride_only: form.grant_only ? false : form.first_ride_only,
        is_public: form.grant_only ? false : form.is_public,
      };
      // 00666: marketing sends is_active like an admin; the server no longer keeps its saves off.
      const payload = { ...base, is_active: form.is_active };
      // The column-missing retry for `first_ride_only` (00482) / `is_public`
      // (00519) lives in promotionService — it strips those columns and
      // retries so the promo still saves before the migration lands.
      if (editingId) {
        // No silent case here: before 00666 the server refuses marketing's activation or live edit
        // with an error (promo_activation_requires_admin / promo_active_locked), shown below.
        await promotionService.update(editingId, payload);
        showToast('success', t('promotions.toast_updated', { defaultValue: 'Promoción actualizada' }));
        const prev = items.find((i) => i.id === editingId);
        offerNotifyOnPublish({
          ...(prev as Promotion),
          ...payload,
          id: editingId,
          notified_at: prev?.notified_at ?? null,
        });
      } else {
        // grant_only is chosen once at creation. Ordinary promotions omit it so they
        // still save before 00674; updates never carry this immutable flag.
        const created = await promotionService.create({
          ...payload,
          ...(form.grant_only ? { grant_only: true } : {}),
          notified_at: null,
        });
        if (payload.is_active && !created.is_active) {
          // A server still on 00642 saves marketing's promotions switched off, without an error.
          // Say so, and send no publish push: offerNotifyOnPublish skips an inactive promotion.
          showToast('warning', t('promotions.toast_saved_inactive', {
            defaultValue: 'Promoción guardada, pero quedó apagada. Un administrador tiene que activarla.',
          }), 8000);
        } else {
          showToast('success', t('promotions.toast_created', { defaultValue: 'Promoción creada' }));
          offerNotifyOnPublish(created);
        }
      }
      // A save can switch on a draft left pending before 00666: the Sidebar recounts its dot.
      announcePromotionsChanged();
      resetForm();
      await loadItems();
    } catch (err) {
      // `promotions_code_key` UNIQUE(code) → the raw Postgres text
      // ("duplicate key value violates unique constraint …") was shown to the
      // admin verbatim. Say what actually happened.
      const raw = getErrorMessage(err);
      const isDupe =
        (err as { code?: string } | null)?.code === '23505' ||
        /duplicate key|promotions_code_key|unique constraint/i.test(raw);
      showToast(
        'error',
        isDupe
          ? t('promotions.error_code_taken', {
              defaultValue: 'Ya existe una promoción con ese código. Elige otro.',
            })
          : raw,
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleEdit = (p: Promotion) => {
    setForm({
      code: p.code,
      type: p.type,
      discount_percent: p.discount_percent ?? 0,
      discount_fixed_cup: p.discount_fixed_cup ?? 0,
      max_uses: p.max_uses != null ? String(p.max_uses) : '',
      is_active: p.is_active,
      valid_from: isoToInput(p.valid_from),
      valid_until: isoToInput(p.valid_until),
      title_es: p.title_es ?? '',
      body_es: p.body_es ?? '',
      image_url: p.image_url ?? '',
      notify_on_publish: p.notify_on_publish,
      first_ride_only: p.first_ride_only ?? false,
      // Pre-00519 rows have no column → they are public marketing codes.
      is_public: p.is_public ?? true,
      grant_only: p.grant_only ?? false,
    });
    setEditingId(p.id);
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    try {
      await promotionService.remove(id);
      showToast('success', t('promotions.toast_deleted', { defaultValue: 'Promoción eliminada' }));
      announcePromotionsChanged();
      await loadItems();
    } catch (err) {
      // A promo already redeemed in rides / recorded in promotion_uses keeps its
      // FK as RESTRICT on purpose (financial/audit history). Surface a friendly
      // "deactivate instead" message rather than the raw Postgres FK error.
      const code = (err as { code?: string } | null)?.code;
      const raw = getErrorMessage(err);
      const isFkBlocked = code === '23503' || /foreign key|violates foreign/i.test(raw);
      showToast(
        'error',
        isFkBlocked
          ? t('promotions.delete_in_use', {
              defaultValue:
                'No se puede eliminar: esta promoción ya se usó en viajes. Desactívala en lugar de borrarla.',
            })
          : raw,
      );
    }
  };

  const handleNotify = async (p: Promotion) => {
    // Again: it can end while the dialog is open.
    if (!canAnnounce(p)) {
      setNotifyTarget(null);
      showToast('warning', t('audience_confirm.ended_meanwhile', {
        defaultValue: 'Terminó mientras confirmabas, así que no se avisó a nadie.',
      }), 8000);
      return;
    }
    try {
      const { targeted } = await notificationService.broadcastToActiveUsers({
        title: p.title_es || p.code,
        body: p.body_es ?? '',
        contentType: 'promo',
        contentId: p.id,
      });
      // Stamp notified_at so publishing again does not offer it. The push already went out: a failed
      // stamp must not show as a failed send, which would invite sending it twice.
      await promotionService.update(p.id, { notified_at: new Date().toISOString() }).catch((err: unknown) => {
        console.warn('[notify] could not stamp notified_at:', getErrorMessage(err));
      });
      showToast(
        'success',
        targeted > 0
          ? t('promotions.toast_notified', {
              defaultValue: 'Notificación enviada a {{count}} usuarios',
              count: targeted,
            })
          : t('promotions.toast_notified_none', {
              defaultValue: 'No hay usuarios activos con notificaciones habilitadas.',
            }),
      );
      setNotifyTarget(null);
    } catch (err) {
      showToast(
        'error',
        err instanceof PushBatchError
          ? t('notifications.partial_send_error', { sent: err.sent, targeted: err.targeted })
          : err instanceof Error
            ? err.message
            : t('promotions.notify_error', { defaultValue: 'No pudimos enviar la notificación.' }),
      );
    }
  };

  // Admins and marketing (00666). Turning a promotion on switches on the version this list shows:
  // approve() refuses one that changed since (00642), and the server stamps who turned it on.
  const handleToggleActive = useCallback(async (p: Promotion) => {
    try {
      if (p.is_active) {
        // pause() turns it off only if it is on right now. False: someone already turned it off
        // after this list loaded, so there is nothing to announce; just show the current list.
        const paused = await promotionService.pause(p.id);
        if (paused) {
          showToast('success', t('promotions.toast_deactivated', { defaultValue: 'Promoción desactivada' }));
        }
      } else {
        await promotionService.approve(p.id, p.revision ?? 0);
        announcePromotionsChanged();
        showToast('success', t('promotions.toast_activated', { defaultValue: 'Promoción activada' }));
        // Activating (was inactive) is a "publish" event → maybe offer the push.
        offerNotifyOnPublish({ ...p, is_active: true });
      }
      await loadItems();
    } catch (err) {
      if (promotionChanged(err)) {
        showToast('error', t('promotions.changed_since_loaded', {
          defaultValue: 'La promoción cambió mientras la revisabas. Revisa la versión nueva antes de activarla.',
        }));
        await loadItems();
        return;
      }
      showToast('error', getErrorMessage(err));
    }
  }, [showToast, t, offerNotifyOnPublish, loadItems]);

  const sortedItems = useMemo(() => {
    if (!sort) return items;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof Promotion;
    return [...items].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [items, sort]);

  const columns: DataColumn<Promotion>[] = useMemo(
    () => [
      {
        id: 'code',
        truncate: { maxWidth: '15rem', text: (p) => [p.code, p.title_es].filter(Boolean).join(' · ') },
        header: t('promotions.col_code', { defaultValue: 'Código' }),
        cell: (p) => (
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono font-medium text-ink">{p.code}</span>
              {p.is_public === false && (
                <span className="shrink-0 rounded-full bg-surface-sunken px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-ink-muted">
                  {t('promotions.badge_private', { defaultValue: 'Privado' })}
                </span>
              )}
              {p.grant_only && (
                <span className="shrink-0 rounded-full bg-primary-500/10 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-primary-700 dark:text-primary-400">
                  {t('promotions.badge_grant_only', { defaultValue: 'Disculpa' })}
                </span>
              )}
            </span>
            {p.title_es && <span className="truncate text-[11px] text-ink-muted">{p.title_es}</span>}
          </span>
        ),
        primary: true,
        sortKey: 'code',
      },
      {
        id: 'type',
        header: t('promotions.col_type', { defaultValue: 'Tipo' }),
        cell: (p) => (
          <span className="flex min-w-0 flex-col">
            <span className="text-ink">{typeLabel(p.type)}</span>
            <span className="font-mono text-[11px] text-ink-muted">{discountLabel(p)}</span>
          </span>
        ),
        hideBelow: 'md',
      },
      {
        id: 'is_active',
        header: t('promotions.col_status', { defaultValue: 'Estado' }),
        cell: (p) =>
          p.is_active ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              {t('promotions.status_active', { defaultValue: 'Activa' })}
            </span>
          ) : p.pending_approval ? (
            <span className="flex flex-col items-start gap-1">
              <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                {t('promotions.status_pending', { defaultValue: 'Pendiente de aprobación' })}
              </span>
              {canWrite && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleToggleActive(p);
                  }}
                  className="rounded-full bg-ink px-2.5 py-0.5 text-[10.5px] font-medium text-surface transition-opacity hover:opacity-90"
                >
                  {t('promotions.action_approve', { defaultValue: 'Aprobar y activar' })}
                </button>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-surface-sunken px-2 py-0.5 text-[10px] font-medium text-ink-muted">
              {t('promotions.status_inactive', { defaultValue: 'Inactiva' })}
            </span>
          ),
        width: '170px',
      },
      {
        id: 'uses',
        header: t('promotions.col_uses', { defaultValue: 'Usos' }),
        cell: (p) => (
          <span className="font-mono text-ink-muted">
            {p.current_uses}
            {p.max_uses != null ? ` / ${p.max_uses}` : ''}
          </span>
        ),
        width: '90px',
        hideBelow: 'lg',
      },
      {
        id: 'valid',
        header: t('promotions.col_valid', { defaultValue: 'Vigencia' }),
        cell: (p) => (
          <span className="text-[11px] text-ink-muted">
            {p.valid_from ? formatAdminDate(p.valid_from) : '—'}
            <span className="mx-1 text-ink-subtle">→</span>
            {p.valid_until ? formatAdminDate(p.valid_until) : '∞'}
          </span>
        ),
        hideBelow: 'lg',
      },
      {
        id: 'created_at',
        header: t('promotions.col_created', { defaultValue: 'Creada' }),
        cell: (p) => <span className="text-ink-muted">{formatAdminDate(p.created_at)}</span>,
        hideBelow: 'lg',
        sortKey: 'created_at',
        width: '170px',
      },
    ],
    [t, typeLabel, discountLabel, handleToggleActive, canWrite],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('promotions.page_eyebrow', { defaultValue: 'Crecimiento · códigos promo' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('promotions.title', { defaultValue: 'Promociones' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('promotions.page_description', { defaultValue: 'Códigos de descuento y bonos. Activa una para avisar a todos por push.' })}
          </p>
        </div>
        {canWrite && !showForm && (
          <button
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-[12.5px] font-medium text-surface transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('promotions.new', { defaultValue: 'Nueva promoción' })}
          </button>
        )}
      </div>

      {canApprove && pendingCount > 0 && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[13px] font-medium text-amber-800 dark:text-amber-400"
        >
          <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('promotions.pending_strip', { defaultValue: 'Promociones esperando aprobación: {{count}}', count: pendingCount })}
        </div>
      )}

      {showForm && (
        <div className="admin-card p-5 animate-fade-in">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
              {editingId
                ? t('promotions.editing', { defaultValue: 'Editando promoción' })
                : t('promotions.new', { defaultValue: 'Nueva promoción' })}
            </p>
            <button
              disabled={saving}
              onClick={resetForm}
              className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunken hover:text-ink"
              aria-label={t('promotions.close', { defaultValue: 'Cerrar' })}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field label={t('promotions.field_code', { defaultValue: 'Código' })}>
              <input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="BIENVENIDA20"
                className={`${inputCls} font-mono uppercase`}
              />
            </Field>
            <Field label={t('promotions.field_type', { defaultValue: 'Tipo' })}>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as PromotionType })}
                className={inputCls}
              >
                <option value="percentage_discount">{t('promotions.type_percentage', { defaultValue: 'Descuento %' })}</option>
                <option value="fixed_discount">{t('promotions.type_fixed', { defaultValue: 'Descuento fijo' })}</option>
                <option value="bonus_credit">{t('promotions.type_bonus', { defaultValue: 'Bono % (descuento en viaje)' })}</option>
              </select>
              {form.type === 'bonus_credit' && (
                <p className="mt-1 text-[11px] text-ink-muted">
                  {t('promotions.type_bonus_hint', { defaultValue: 'Se aplica como % de descuento sobre el viaje — NO acredita saldo a la billetera.' })}
                </p>
              )}
            </Field>
            {/* bonus_credit reads discount_percent server-side (identical to
                percentage_discount) — binding it to the CUP field produced
                promos that validated with a 0 discount. */}
            {form.type !== 'fixed_discount' ? (
              <Field label={t('promotions.field_discount_pct', { defaultValue: 'Descuento (%)' })}>
                <input
                  type="number"
                  value={form.discount_percent}
                  onChange={(e) => setForm({ ...form, discount_percent: Number(e.target.value) })}
                  className={inputCls}
                />
              </Field>
            ) : (
              <Field label={t('promotions.field_discount_cup', { defaultValue: 'Monto (CUP)' })}>
                <input
                  type="number"
                  value={form.discount_fixed_cup}
                  onChange={(e) => setForm({ ...form, discount_fixed_cup: Number(e.target.value) })}
                  className={inputCls}
                />
              </Field>
            )}
            <Field label={t('promotions.field_max_uses', { defaultValue: 'Usos máximos (vacío = sin límite)' })}>
              <input
                type="number"
                value={form.max_uses}
                onChange={(e) => setForm({ ...form, max_uses: e.target.value })}
                placeholder="∞"
                className={inputCls}
              />
            </Field>
            <Field label={t('promotions.field_valid_from', { defaultValue: 'Vigente desde (hora de Cuba)' })}>
              <input
                type="datetime-local"
                value={form.valid_from}
                onChange={(e) => setForm({ ...form, valid_from: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t('promotions.field_valid_until', { defaultValue: 'Vigente hasta (hora de Cuba, opcional)' })}>
              <input
                type="datetime-local"
                value={form.valid_until}
                onChange={(e) => setForm({ ...form, valid_until: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label={t('promotions.field_push_title', { defaultValue: 'Título del aviso (push)' })}>
              <input
                value={form.title_es}
                onChange={(e) => setForm({ ...form, title_es: e.target.value })}
                placeholder={t('promotions.placeholder_push_title', { defaultValue: '¡20% en tu próximo viaje!' })}
                className={inputCls}
              />
            </Field>
            <Field label={t('promotions.field_push_body', { defaultValue: 'Cuerpo del aviso (push)' })}>
              <textarea
                rows={2}
                value={form.body_es}
                onChange={(e) => setForm({ ...form, body_es: e.target.value })}
                placeholder={t('promotions.placeholder_push_body', { defaultValue: 'Usa el código BIENVENIDA20 antes del domingo.' })}
                className={textareaCls}
              />
            </Field>
            <Field label={t('promotions.field_image', { defaultValue: 'Imagen (URL, opcional)' })}>
              <input
                value={form.image_url}
                onChange={(e) => setForm({ ...form, image_url: e.target.value })}
                placeholder="https://…"
                className={inputCls}
              />
            </Field>
            <Field label={t('promotions.field_active', { defaultValue: 'Activa' })}>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="h-4 w-4 rounded border-line"
                />
                {t('promotions.active_help', { defaultValue: 'El código se puede canjear' })}
              </label>
            </Field>
            <Field label={t('promotions.field_first_ride_only', { defaultValue: 'Solo primer viaje' })}>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={form.first_ride_only}
                  disabled={form.grant_only}
                  onChange={(e) => setForm({ ...form, first_ride_only: e.target.checked })}
                  className="h-4 w-4 rounded border-line disabled:opacity-50"
                />
                {/* The old copy ended in "(requiere mig 00482)" — an internal note
                    that leaked into the panel. 00482 has been live for a while
                    (column + validate_promo_code + the rides trigger, all three
                    verified in prod), so the caveat only read as "this might not
                    work". Say what the flag does instead. */}
                {t('promotions.first_ride_only_help', { defaultValue: 'Solo lo pueden usar personas que todavía no completaron ningún viaje' })}
              </label>
            </Field>
            <Field label={t('promotions.field_grant_only', { defaultValue: 'Cupón de disculpa' })}>
              <label className={`inline-flex items-center gap-2 text-[13px] ${editingId ? 'text-ink-subtle' : 'text-ink'}`}>
                <input
                  type="checkbox"
                  checked={form.grant_only}
                  disabled={!!editingId}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      grant_only: e.target.checked,
                      is_public: e.target.checked ? false : form.is_public,
                      first_ride_only: e.target.checked ? false : form.first_ride_only,
                      notify_on_publish: e.target.checked ? false : form.notify_on_publish,
                    })
                  }
                  className="h-4 w-4 rounded border-line disabled:opacity-50"
                />
                {editingId
                  ? t('promotions.grant_only_locked', { defaultValue: 'Se elige al crear la promoción' })
                  : t('promotions.grant_only_help', {
                      defaultValue: 'Solo lo usa quien lo recibe de soporte desde Sin chofer. No se publica.',
                    })}
              </label>
            </Field>
            <Field label={t('promotions.field_visibility', { defaultValue: 'Visibilidad' })}>
              <label className="inline-flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={!form.is_public}
                  disabled={form.grant_only}
                  onChange={(e) => setForm({ ...form, is_public: !e.target.checked })}
                  className="h-4 w-4 rounded border-line disabled:opacity-50"
                />
                {t('promotions.private_help', { defaultValue: 'Código privado (influencer / partner)' })}
              </label>
              <p className="mt-1 text-[11px] text-ink-muted">
                {form.is_public
                  ? t('promotions.public_hint', {
                      defaultValue: 'Público: aparece en el carrusel PROMOS del inicio de todos los usuarios.',
                    })
                  : t('promotions.private_hint', {
                      defaultValue: 'Privado: no aparece en ningún listado ni push. Solo lo canjea quien lo reciba del influencer.',
                    })}
              </p>
            </Field>
            <Field label={t('promotions.field_notify_on_publish', { defaultValue: 'Notificar al publicar' })}>
              <label className={`inline-flex items-center gap-2 text-[13px] ${form.is_public ? 'text-ink' : 'text-ink-subtle'}`}>
                <input
                  type="checkbox"
                  checked={form.is_public && form.notify_on_publish}
                  disabled={!form.is_public}
                  onChange={(e) => setForm({ ...form, notify_on_publish: e.target.checked })}
                  className="h-4 w-4 rounded border-line disabled:opacity-50"
                />
                {form.is_public
                  ? t('promotions.notify_on_publish_help', { defaultValue: 'Al activarla te dice a cuántas personas llega y te pide confirmar' })
                  : t('promotions.notify_disabled_private', { defaultValue: 'No disponible para códigos privados' })}
              </label>
            </Field>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              disabled={saving}
              onClick={resetForm}
              className="rounded-full border border-line bg-surface px-4 py-1.5 text-[12.5px] font-medium text-ink hover:bg-surface-sunken"
            >
              {t('promotions.cancel', { defaultValue: 'Cancelar' })}
            </button>
            <button
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-full bg-ink px-4 py-1.5 text-[12.5px] font-medium text-surface transition-opacity hover:opacity-90"
            >
              {t('promotions.save', { defaultValue: 'Guardar' })}
            </button>
          </div>
        </div>
      )}

      <DataTable<Promotion>
        columns={columns}
        rows={sortedItems}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void loadItems()}
        empty={{
          icon: Ticket,
          title: t('promotions.empty_title', { defaultValue: 'Sin promociones' }),
          body: t('promotions.empty_body', { defaultValue: 'Crea la primera para ofrecer un descuento y avisar a todos.' }),
          action: canWrite ? {
            label: t('promotions.new', { defaultValue: 'Nueva promoción' }),
            onClick: () => {
              resetForm();
              setShowForm(true);
            },
          } : undefined,
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore }}
        pageSizes={[]}
        onPaginationChange={(next) => setPage(next.page)}
        rowActions={canWrite && !saving ? [
          { label: t('promotions.action_edit', { defaultValue: 'Editar' }), onClick: (p) => handleEdit(p) },
          {
            label: t('promotions.action_activate', { defaultValue: 'Activar' }),
            visible: (p) => !p.is_active,
            onClick: (p) => void handleToggleActive(p),
          },
          {
            label: t('promotions.action_deactivate', { defaultValue: 'Desactivar' }),
            visible: (p) => p.is_active,
            onClick: (p) => void handleToggleActive(p),
          },
          {
            label: t('promotions.action_notify', { defaultValue: 'Notificar ahora' }),
            visible: canAnnounce,
            onClick: (p) => setNotifyTarget({ item: p, justPublished: false }),
          },
          {
            label: t('promotions.action_delete', { defaultValue: 'Eliminar' }),
            tone: 'danger',
            onClick: (p) => setDeleteModalId(p.id),
          },
        ] : undefined}
      />

      <AdminConfirmModal
        open={!!deleteModalId}
        title={t('promotions.delete_title', { defaultValue: 'Eliminar promoción' })}
        message={t('promotions.delete_confirm', { defaultValue: 'Esta acción no se puede deshacer.' })}
        variant="danger"
        onConfirm={async () => {
          if (deleteModalId) {
            await handleDelete(deleteModalId);
            setDeleteModalId(null);
          }
        }}
        onCancel={() => setDeleteModalId(null)}
      />

      <NotifyAllModal
        notice={
          notifyTarget && {
            title: notifyTarget.item.title_es || notifyTarget.item.code,
            body: notifyTarget.item.body_es,
          }
        }
        justPublished={notifyTarget?.justPublished ?? false}
        onConfirm={async () => {
          if (notifyTarget) await handleNotify(notifyTarget.item);
        }}
        onCancel={() => setNotifyTarget(null)}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">{label}</span>
      {children}
    </label>
  );
}

const inputCls =
  'h-9 rounded-lg border border-line bg-surface px-2.5 text-[13px] text-ink focus:border-primary-500 focus:outline-none';
const textareaCls =
  'rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink focus:border-primary-500 focus:outline-none';
