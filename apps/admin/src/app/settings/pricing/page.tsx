'use client';

import { useEffect, useState } from 'react';
import { adminService } from '@tricigo/api/services/admin';
import { AppError } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { PricingRule, Zone, ServiceTypeSlug } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { STICKY_ACTION_CELL } from '@/components/data/DataTable';
import { DataTablePagination } from '@/components/data/DataTablePagination';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { SERVICE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { PANEL_PAGE_SIZES, usePanelList } from '@/hooks/usePanelList';
import { SettingsHeader, SettingsSkeleton, SettingsSkeletonRow } from '@/components/panel/SettingsHeader';

// 'mensajeria' is deliberately absent from both lists. A delivery is priced as
// the vehicle the rider picks (#419): the ride is created with that vehicle's
// service_type, so it matches the vehicle's pricing rules. No ride is ever
// created with service_type='mensajeria', which made the filter show an empty
// list and let an admin author rules that could never apply.
const SERVICE_TAB_KEYS = [
  { labelKey: 'pricing.filter_all', value: 'all' },
  { labelKey: 'pricing.filter_triciclo', value: 'triciclo_basico' },
  { labelKey: 'pricing.filter_moto', value: 'moto_standard' },
  { labelKey: 'pricing.filter_moto_deportiva', value: 'moto_deportiva' },
  { labelKey: 'pricing.filter_auto', value: 'auto_standard' },
  { labelKey: 'pricing.filter_confort', value: 'auto_confort' },
  { labelKey: 'drivers.type_bicicleta', value: 'bicicleta_envio' },
] as const;

// Without bicicleta_envio: its rules are written by the server from the moto's (00780).
const SERVICE_OPTIONS = [
  'triciclo_basico',
  'moto_standard',
  // 00856: priced from its own rules, like any service.
  'moto_deportiva',
  'auto_standard',
  'auto_confort',
];

const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

type ZoneRow = Omit<Zone, 'boundary'>;

function getTimeBand(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return null;
  const s = start.substring(0, 5);
  if (s === '06:00') return 'morning';
  if (s === '12:00') return 'afternoon';
  if (s === '18:00') return 'night';
  if (s === '00:00') return 'dawn';
  return null;
}

function TimeBandBadge({ start, end, t }: { start: string | null | undefined; end: string | null | undefined; t: (key: string, opts?: Record<string, string>) => string }) {
  const band = getTimeBand(start, end);
  if (!band) {
    if (!start && !end) return <span className="text-ink-subtle text-xs">{t('pricing.time_band_24h')}</span>;
    return <span className="text-xs">{start} - {end}</span>;
  }
  const configs: Record<string, { emoji: string; label: string; color: string }> = {
    morning: { emoji: '\u{1F305}', label: t('pricing.time_band_morning'), color: 'bg-amber-100 text-amber-700' },
    afternoon: { emoji: '\u{2600}\u{FE0F}', label: t('pricing.time_band_afternoon'), color: 'bg-yellow-100 text-yellow-700' },
    night: { emoji: '\u{1F319}', label: t('pricing.time_band_night'), color: 'bg-indigo-100 text-indigo-700' },
    dawn: { emoji: '\u{1F311}', label: t('pricing.time_band_dawn'), color: 'bg-purple-100 text-purple-700' },
  };
  const c = configs[band]!;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${c.color}`}>
      {c.emoji} {c.label}
    </span>
  );
}

// Pricing matrix component
function PricingMatrix({ rules, t }: { rules: PricingRule[]; t: (key: string) => string }) {
  const serviceTypes = ['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard'];
  const serviceLabels: Record<string, string> = {
    triciclo_basico: 'Triciclo',
    moto_standard: 'Moto',
    moto_deportiva: 'Moto Deportiva',
    auto_standard: 'Auto',
  };
  const bands = [
    { key: 'morning', label: t('pricing.time_band_morning'), emoji: '\u{1F305}', start: '06:00' },
    { key: 'afternoon', label: t('pricing.time_band_afternoon'), emoji: '\u{2600}\u{FE0F}', start: '12:00' },
    { key: 'night', label: t('pricing.time_band_night'), emoji: '\u{1F319}', start: '18:00' },
    { key: 'dawn', label: t('pricing.time_band_dawn'), emoji: '\u{1F311}', start: '00:00' },
  ];

  return (
    <div className="admin-card p-4 mb-6">
      <h3 className="text-sm font-semibold text-ink mb-3">{t('pricing.pricing_matrix')}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-line">
              <th className="text-left py-2 px-2 font-medium text-ink-muted">Servicio</th>
              {bands.map((b) => (
                <th key={b.key} className="text-center py-2 px-2 font-medium text-ink-muted">
                  {b.emoji} {b.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {serviceTypes.map((svc) => (
              <tr key={svc} className="border-b border-line">
                <td className="py-2 px-2 font-semibold text-ink">{serviceLabels[svc]}</td>
                {bands.map((b) => {
                  const rule = rules.find(
                    (r) =>
                      r.is_active &&
                      r.service_type === svc &&
                      r.time_window_start &&
                      r.time_window_start.substring(0, 5) === b.start,
                  );
                  if (!rule) return <td key={b.key} className="text-center py-2 px-2 text-ink-subtle">—</td>;
                  return (
                    <td key={b.key} className="text-center py-2 px-2">
                      <div className="font-mono font-semibold">{formatCUP(rule.base_fare_cup)}</div>
                      <div className="text-ink-subtle">{formatCUP(rule.per_km_rate_cup)}/km</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A rule kept on screen after a read that failed. Unread: it follows one that was changed since, and the server wrote it. */
type KeptRule = PricingRule & { unread?: boolean };

/**
 * The whole table, a few bands of each service, in one read: the list, the matrix and the editor are the same answer,
 * and none of them can keep a price another one no longer has.
 */
const readRules = async () => ({ rows: await adminService.getPricingRules(), hasMore: false, total: null });
const countedHere = async () => null;

export default function PricingPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // Writes to pricing_rules are super_admin-only (mig 00292). Mirror the
  // RLS in the UI: without this, a regular admin's UPDATE/DELETE filters
  // to 0 rows without error and the edit silently reverts.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  const { rows: readRows, error, failed, loading, refresh, dismissError } = usePanelList({}, readRules, countedHere);
  const [filter, setFilter] = useState('all');
  const [paging, setPaging] = useState({ page: 0, pageSize: PANEL_PAGE_SIZES[0]! });
  const [zones, setZones] = useState<ZoneRow[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<PricingRule>>({});
  const [saving, setSaving] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    service_type: 'triciclo_basico',
    base_fare_cup: 0,
    per_km_rate_cup: 0,
    per_minute_rate_cup: 0,
    min_fare_cup: 0,
    time_window_start: '',
    time_window_end: '',
    day_of_week: [] as number[],
  });
  const [creating, setCreating] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [confirmModal, setConfirmModal] = useState<{open: boolean; action: () => void; title: string; message: string; variant?: 'danger' | 'warning' | 'default'}>({open: false, action: () => {}, title: '', message: ''});

  function validatePricingForm() {
    const errors: Record<string, string> = {};
    if (!createForm.service_type) errors.service_type = t('common.field_required', { defaultValue: 'Campo obligatorio' });
    if (createForm.base_fare_cup < 0) errors.base_fare_cup = t('common.must_be_positive', { defaultValue: 'Debe ser positivo' });
    if (createForm.per_km_rate_cup < 0) errors.per_km_rate_cup = t('common.must_be_positive');
    if (createForm.per_minute_rate_cup < 0) errors.per_minute_rate_cup = t('common.must_be_positive');
    if (createForm.min_fare_cup < 0) errors.min_fare_cup = t('common.must_be_positive');
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }

  // Fetch zones once for name mapping
  useEffect(() => {
    adminService.getZones().then(setZones).catch(() => {});
  }, []);

  const read: KeptRule[] | null = loading || failed ? null : readRows;
  // After a failed read the list hook has no rows. The last ones read stay on screen; without them the
  // rules are unknown, not "none". A dash in the matrix says that a service has no price in that band.
  const [lastRead, setLastRead] = useState(read);
  useEffect(() => { if (read) setLastRead(read); }, [read]);
  const known = read ?? lastRead;
  const unread = failed && !known;
  const listed = (known ?? []).filter((r) => filter === 'all' || r.service_type === filter);
  const { pageSize } = paging;
  const page = Math.min(paging.page, Math.max(0, Math.ceil(listed.length / pageSize) - 1));
  const rules = listed.slice(page * pageSize, (page + 1) * pageSize);

  /** After a write: the rows that stay if the next read fails carry it, so that no edit starts from an old price. */
  function reread(id: string, change: (rows: KeptRule[]) => KeptRule[]) {
    setLastRead((prev) => prev && change(prev).map((r) => (r.derived_from === id ? { ...r, unread: true } : r)));
    refresh();
  }

  const zoneMap = new Map(zones.map((z) => [z.id, z.name]));

  function startEdit(rule: PricingRule) {
    setEditingId(rule.id);
    setEditForm({
      base_fare_cup: rule.base_fare_cup,
      per_km_rate_cup: rule.per_km_rate_cup,
      per_minute_rate_cup: rule.per_minute_rate_cup,
      min_fare_cup: rule.min_fare_cup,
      time_window_start: rule.time_window_start,
      time_window_end: rule.time_window_end,
      day_of_week: rule.day_of_week,
    });
  }

  /**
   * The server refuses every ride under the minimum of the service (tg_rides_validate_estimated_fare), so a
   * band in use never has a lower one. Read when it is saved: null, or what to say.
   */
  async function minimumRefused(service: string, minimum: number): Promise<string | null> {
    const floor = (await adminService.getServiceTypeConfigs()).find((s) => s.slug === service)?.min_fare_cup;
    return floor != null && minimum < floor ? t('pricing.min_below_service', { min: formatCUP(floor) }) : null;
  }

  /** What to say when a band could not be written. If somebody else changed it, the list is read again. */
  function notSaved(err: unknown): string {
    if (err instanceof AppError && err.code === 'PRICING_RULE_CHANGED') {
      refresh();
      return t('pricing.rule_changed');
    }
    return err instanceof AppError && err.code === 'FX_UNAVAILABLE' ? t('pricing.rate_unavailable') : getErrorMessage(err);
  }

  async function handleSave() {
    if (!editingId) return;
    // The create form validates negatives (validatePricingForm); the edit
    // form must too — a negative fare would poison fare calculation.
    const fareFields = ['base_fare_cup', 'per_km_rate_cup', 'per_minute_rate_cup', 'min_fare_cup'] as const;
    const invalid = fareFields.some((f) => {
      const v = editForm[f];
      return typeof v === 'number' && (!Number.isFinite(v) || v < 0);
    });
    if (invalid) {
      showToast('error', t('common.must_be_positive', { defaultValue: 'Debe ser positivo' }));
      return;
    }
    setSaving(true);
    try {
      const updates = { ...editForm };
      const original = rules.find((row) => row.id === editingId);
      for (const field of fareFields) {
        if (original && updates[field] === original[field]) delete updates[field];
      }
      const refused = original?.is_active
        ? await minimumRefused(original.service_type, updates.min_fare_cup ?? original.min_fare_cup) : null;
      if (refused) {
        showToast('error', refused);
        return;
      }
      await adminService.updatePricingRule(editingId, updates, original);
      reread(editingId, (rows) => rows.map((r) => (r.id === editingId ? { ...r, ...updates } : r)));
      setEditingId(null);
    } catch (err) {
      showToast('error', notSaved(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(rule: PricingRule) {
    try {
      const refused = rule.is_active ? null : await minimumRefused(rule.service_type, rule.min_fare_cup);
      if (refused) {
        showToast('error', refused);
        return;
      }
      await adminService.updatePricingRule(rule.id, { is_active: !rule.is_active }, rule);
      reread(rule.id, (rows) => rows.map((r) => (r.id === rule.id ? { ...r, is_active: !rule.is_active } : r)));
    } catch (err) {
      // The comment here used to read "Error handled by UI" — no UI handled it.
      // Every other handler on this screen toasts; only this one stayed quiet,
      // so a rejected fare rule looked like a dead button.
      showToast('error', notSaved(err));
    }
  }

  async function handleDelete(rule: PricingRule) {
    setConfirmModal({open: true, title: t('pricing.confirm_delete'), message: t('pricing.confirm_delete'), variant: 'danger', action: async () => {
      setConfirmModal(prev => ({...prev, open: false}));
      try {
        await adminService.deletePricingRule(rule.id);
        reread(rule.id, (rows) => rows.filter((r) => r.id !== rule.id));
      } catch (err) {
        showToast('error', t('pricing.error_deleting'));
      }
    }});
  }

  async function handleCreate() {
    if (!validatePricingForm()) return;
    setCreating(true);
    try {
      const refused = await minimumRefused(createForm.service_type, createForm.min_fare_cup);
      if (refused) {
        setFormErrors({ min_fare_cup: refused });
        return;
      }
      await adminService.createPricingRule({
        service_type: createForm.service_type as ServiceTypeSlug,
        // 00725: a pricing rule never carries a zone (pricing_rules_zone_id_unused):
        // the apps would apply it citywide. Zone minimums live in zone_fare_minimums.
        zone_id: null,
        base_fare_cup: createForm.base_fare_cup,
        per_km_rate_cup: createForm.per_km_rate_cup,
        per_minute_rate_cup: createForm.per_minute_rate_cup,
        min_fare_cup: createForm.min_fare_cup,
        time_window_start: createForm.time_window_start || null,
        time_window_end: createForm.time_window_end || null,
        day_of_week: createForm.day_of_week.length > 0 ? createForm.day_of_week : null,
        is_active: true,
      });
      // There is one more: if the next read fails, the rules from before leave its band without a price.
      setLastRead(null);
      refresh();
      setShowCreate(false);
      setFormErrors({});
      setCreateForm({
        service_type: 'triciclo_basico',
        base_fare_cup: 0,
        per_km_rate_cup: 0,
        per_minute_rate_cup: 0,
        min_fare_cup: 0,
        time_window_start: '',
        time_window_end: '',
        day_of_week: [],
      });
    } catch (err) {
      showToast('error', err instanceof AppError && err.code === 'FX_UNAVAILABLE'
        ? t('pricing.rate_unavailable') : t('pricing.error_creating'));
    } finally {
      setCreating(false);
    }
  }

  function cupInput(field: keyof PricingRule) {
    const labelMap: Record<string, string> = {
      base_fare_cup: t('pricing.col_base'),
      per_km_rate_cup: t('pricing.col_per_km'),
      per_minute_rate_cup: t('pricing.col_per_min'),
      min_fare_cup: t('pricing.col_min'),
    };
    return (
      <input
        type="number"
        aria-label={labelMap[field] ?? field}
        className="w-20 px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
        value={(editForm[field] as number) ?? 0}
        onChange={(e) => setEditForm((f) => ({ ...f, [field]: Math.round(parseFloat(e.target.value || '0')) }))}
        step="1"
      />
    );
  }

  return (
    <div>
      <SettingsHeader
        title={t('pricing.title')}
        actions={(
            <button
              onClick={() => setShowCreate(!showCreate)}
              disabled={!isSuperAdmin}
              title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              + {t('pricing.create_rule')}
            </button>
        )}
      />
      {error && (
        <AdminErrorBanner
          message={error}
          onRetry={refresh}
          onDismiss={unread ? undefined : dismissError}
        />
      )}

      {!superAdminLoading && !isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-4 mb-6 text-sm" role="status">
          {t('platform_config.requires_super_admin', {
            defaultValue:
              'Solo super_admin puede modificar esta configuración. Tu cuenta puede consultar los valores actuales pero no guardarlos.',
          })}
        </div>
      )}

      {/* USD-anchored pricing note */}
      <div className="bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-xl px-4 py-3 mb-6 text-sm">
        {t('pricing.usd_anchor_note', {
          defaultValue:
            'Los precios están anclados en USD. Editas el valor en CUP de hoy y queda guardado su equivalente en dólares; el CUP se recalcula solo con la tasa de ElToque para que la inflación no afecte nuestro ingreso.',
        })}
      </div>

      {/* Pricing Matrix */}
      {known
        ? <PricingMatrix rules={known} t={t} />
        : loading && <div className="mb-6"><SettingsSkeleton rows={3} /></div>}

      {/* Create form */}
      {showCreate && (
        <div className="admin-card p-6 mb-6">
          <h3 className="text-lg font-semibold mb-4">{t('pricing.new_rule_title')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_service_type')}<span className="text-red-500 ml-1">*</span></label>
              <select
                className={`w-full px-3 py-2 border bg-surface text-ink rounded-lg text-sm ${formErrors.service_type ? 'border-red-500' : 'border-line'}`}
                value={createForm.service_type}
                onChange={(e) => { setCreateForm((f) => ({ ...f, service_type: e.target.value })); setFormErrors((prev) => { const { service_type, ...rest } = prev; return rest; }); }}
              >
                {SERVICE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_base_fare')}<span className="text-red-500 ml-1">*</span></label>
              <input
                type="number"
                className={`w-full px-3 py-2 border bg-surface text-ink rounded-lg text-sm ${formErrors.base_fare_cup ? 'border-red-500' : 'border-line'}`}
                value={createForm.base_fare_cup || ''}
                onChange={(e) => { setCreateForm((f) => ({ ...f, base_fare_cup: Math.round(parseFloat(e.target.value || '0')) })); setFormErrors((prev) => { const { base_fare_cup, ...rest } = prev; return rest; }); }}
                step="1"
              />
              {formErrors.base_fare_cup && <p className="text-red-500 text-xs mt-1">{formErrors.base_fare_cup}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_per_km')}<span className="text-red-500 ml-1">*</span></label>
              <input
                type="number"
                className={`w-full px-3 py-2 border bg-surface text-ink rounded-lg text-sm ${formErrors.per_km_rate_cup ? 'border-red-500' : 'border-line'}`}
                value={createForm.per_km_rate_cup || ''}
                onChange={(e) => { setCreateForm((f) => ({ ...f, per_km_rate_cup: Math.round(parseFloat(e.target.value || '0')) })); setFormErrors((prev) => { const { per_km_rate_cup, ...rest } = prev; return rest; }); }}
                step="1"
              />
              {formErrors.per_km_rate_cup && <p className="text-red-500 text-xs mt-1">{formErrors.per_km_rate_cup}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_per_min')}<span className="text-red-500 ml-1">*</span></label>
              <input
                type="number"
                className={`w-full px-3 py-2 border bg-surface text-ink rounded-lg text-sm ${formErrors.per_minute_rate_cup ? 'border-red-500' : 'border-line'}`}
                value={createForm.per_minute_rate_cup || ''}
                onChange={(e) => { setCreateForm((f) => ({ ...f, per_minute_rate_cup: Math.round(parseFloat(e.target.value || '0')) })); setFormErrors((prev) => { const { per_minute_rate_cup, ...rest } = prev; return rest; }); }}
                step="1"
              />
              {formErrors.per_minute_rate_cup && <p className="text-red-500 text-xs mt-1">{formErrors.per_minute_rate_cup}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_min_fare')}<span className="text-red-500 ml-1">*</span></label>
              <input
                type="number"
                className={`w-full px-3 py-2 border bg-surface text-ink rounded-lg text-sm ${formErrors.min_fare_cup ? 'border-red-500' : 'border-line'}`}
                value={createForm.min_fare_cup || ''}
                onChange={(e) => { setCreateForm((f) => ({ ...f, min_fare_cup: Math.round(parseFloat(e.target.value || '0')) })); setFormErrors((prev) => { const { min_fare_cup, ...rest } = prev; return rest; }); }}
                step="1"
              />
              {formErrors.min_fare_cup && <p className="text-red-500 text-xs mt-1">{formErrors.min_fare_cup}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_time_start')}</label>
              <input
                type="time"
                className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm"
                value={createForm.time_window_start}
                onChange={(e) => setCreateForm((f) => ({ ...f, time_window_start: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_time_end')}</label>
              <input
                type="time"
                className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm"
                value={createForm.time_window_end}
                onChange={(e) => setCreateForm((f) => ({ ...f, time_window_end: e.target.value }))}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('pricing.label_days')}</label>
              <div className="flex gap-1 flex-wrap mt-1">
                {DAY_LABELS.map((label, idx) => {
                  const selected = createForm.day_of_week.includes(idx);
                  return (
                    <button
                      key={idx}
                      type="button"
                      aria-pressed={selected}
                      className={`px-2 py-1 rounded text-xs font-medium ${
                        selected ? 'bg-primary-500 text-white' : 'bg-surface-sunken text-ink-muted'
                      }`}
                      onClick={() => {
                        const next = selected
                          ? createForm.day_of_week.filter((d) => d !== idx)
                          : [...createForm.day_of_week, idx];
                        setCreateForm((f) => ({ ...f, day_of_week: next }));
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="flex gap-2 mt-4">
            <button
              onClick={handleCreate}
              disabled={creating || !createForm.service_type}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50"
            >
              {creating ? t('pricing.creating') : t('common.create')}
            </button>
            <button
              onClick={() => { setShowCreate(false); setFormErrors({}); }}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-line bg-surface text-ink hover:bg-surface-sunken"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {SERVICE_TAB_KEYS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => { setFilter(tab.value); setPaging((prev) => ({ ...prev, page: 0 })); }}
            aria-pressed={filter === tab.value}
            aria-label={t(tab.labelKey)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              filter === tab.value
                ? 'bg-primary-500 text-white'
                : 'bg-surface-elevated text-ink-muted border-line hover:border-line-strong'
            }`}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      <div className="admin-card overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-surface-sunken border-b border-line">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_zone')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_service')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_base')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_per_km')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_per_min')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_min')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_time_window')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('pricing.col_active')}</th>
              <th className={`${STICKY_ACTION_CELL} px-4 py-3 text-left font-medium text-ink-muted`}>{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <SettingsSkeletonRow colSpan={9} />
            ) : unread ? (
              <tr>
                <td colSpan={9} className="text-center py-12 text-ink-muted">{t('common.load_error')}</td>
              </tr>
            ) : rules.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-12 text-ink-subtle">
                  {t('pricing.no_rules')}
                </td>
              </tr>
            ) : (
              rules.map((r) => (
                <tr key={r.id} className="border-b border-line hover:bg-surface-sunken">
                  <td className="px-4 py-3 text-ink-muted" title={r.zone_id ? zoneMap.get(r.zone_id) : undefined}>
                    <span className="block max-w-48 truncate">
                      {r.zone_id ? (zoneMap.get(r.zone_id) ?? t('pricing.zone_label')) : t('pricing.global_zone')}
                    </span>
                  </td>
                  <td className="px-4 py-3">{labelFor(t, SERVICE_TYPE_LABEL, r.service_type)}</td>
                  {r.unread ? <td colSpan={6} className="px-4 py-3 text-ink-muted">{t('common.load_error')}</td> : <>
                  <td className="px-4 py-3">
                    {editingId === r.id ? cupInput('base_fare_cup') : formatCUP(r.base_fare_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === r.id ? cupInput('per_km_rate_cup') : formatCUP(r.per_km_rate_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === r.id ? cupInput('per_minute_rate_cup') : formatCUP(r.per_minute_rate_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === r.id ? cupInput('min_fare_cup') : formatCUP(r.min_fare_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === r.id ? (
                      <div className="space-y-1">
                        <div className="flex gap-1 items-center">
                          <input
                            type="time"
                            aria-label={t('pricing.label_time_start')}
                            className="w-24 px-1 py-0.5 border border-line bg-surface text-ink rounded text-xs"
                            value={editForm.time_window_start ?? ''}
                            onChange={(e) => setEditForm((f) => ({ ...f, time_window_start: e.target.value || null }))}
                          />
                          <span>-</span>
                          <input
                            type="time"
                            aria-label={t('pricing.label_time_end')}
                            className="w-24 px-1 py-0.5 border border-line bg-surface text-ink rounded text-xs"
                            value={editForm.time_window_end ?? ''}
                            onChange={(e) => setEditForm((f) => ({ ...f, time_window_end: e.target.value || null }))}
                          />
                        </div>
                        <div className="flex gap-0.5 flex-wrap">
                          {DAY_LABELS.map((label, idx) => {
                            const selected = editForm.day_of_week?.includes(idx);
                            return (
                              <button
                                key={idx}
                                type="button"
                                aria-pressed={selected}
                                className={`px-1 py-0.5 rounded text-10 ${
                                  selected ? 'bg-primary-500 text-white' : 'bg-surface-sunken text-ink-muted'
                                }`}
                                onClick={() => {
                                  const current = editForm.day_of_week ?? [];
                                  const next = selected ? current.filter((d) => d !== idx) : [...current, idx];
                                  setEditForm((f) => ({ ...f, day_of_week: next.length > 0 ? next : null }));
                                }}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <TimeBandBadge start={r.time_window_start} end={r.time_window_end} t={t} />
                        {r.day_of_week && r.day_of_week.length > 0 && (
                          <div className="text-ink-subtle mt-0.5 text-10">
                            {r.day_of_week.map((d) => DAY_LABELS[d]).join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleActive(r)}
                      disabled={!isSuperAdmin || !!r.derived_from}
                      aria-label={r.is_active ? t('pricing.deactivate_rule', { defaultValue: 'Deactivate rule' }) : t('pricing.activate_rule', { defaultValue: 'Activate rule' })}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium disabled:cursor-not-allowed ${
                        r.is_active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'
                      }`}
                    >
                      {r.is_active ? t('common.active') : t('common.inactive')}
                    </button>
                  </td>
                  </>}
                  <td className={`${STICKY_ACTION_CELL} px-4 py-3`}>
                    {r.derived_from ? (
                      <span className="text-xs text-ink-muted">{t('pricing.follows_moto')}</span>
                    ) : editingId === r.id ? (
                      <div className="flex gap-2">
                        <button
                          onClick={handleSave}
                          disabled={saving || !isSuperAdmin}
                          className="px-3 py-1 rounded-lg text-xs font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t('common.save')}
                        </button>
                        <button
                          onClick={() => setEditingId(null)}
                          disabled={saving}
                          className="px-3 py-1 rounded-lg text-xs font-medium border border-line bg-surface text-ink hover:bg-surface-sunken disabled:opacity-50"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          onClick={() => startEdit(r)}
                          // The answer of the row being saved closes the editor: it must be that row's.
                          disabled={saving || !isSuperAdmin}
                          title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                          className="text-sm text-primary-500 hover:underline disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
                        >
                          {t('common.edit')}
                        </button>
                        <button
                          onClick={() => handleDelete(r)}
                          disabled={!isSuperAdmin}
                          title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                          className="text-sm text-red-500 hover:underline disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
                        >
                          {t('pricing.delete_rule')}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <DataTablePagination
        state={{ page, pageSize, total: read ? listed.length : undefined, hasMore: (page + 1) * pageSize < listed.length, rowCount: rules.length }}
        pageSizes={PANEL_PAGE_SIZES}
        onChange={(next) => setPaging((prev) => ({ pageSize: next.pageSize, page: next.pageSize === prev.pageSize ? next.page : 0 }))}
        loading={loading}
        failed={failed}
      />

      <AdminConfirmModal
        open={confirmModal.open}
        title={confirmModal.title}
        message={confirmModal.message}
        variant={confirmModal.variant}
        onConfirm={confirmModal.action}
        onCancel={() => setConfirmModal(prev => ({...prev, open: false}))}
      />
    </div>
  );
}
