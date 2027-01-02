'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Car } from 'lucide-react';
import { adminService } from '@tricigo/api/services/admin';
import { AppError } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { ServiceTypeConfig } from '@tricigo/types';
import { ActiveBadge } from '@/components/data/ActiveBadge';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { SettingsHeader } from '@/components/panel/SettingsHeader';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { useToast } from '@/components/ui/AdminToast';
import { DialogField } from '@/components/ui/DialogField';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { opsErrorMessage } from '@/lib/opsErrors';

/** The server writes the bicycle's prices from the moto's (00780). */
const followsMoto = (config: ServiceTypeConfig) => config.slug === 'bicicleta_envio';

const FARES = ['base_fare_cup', 'per_km_rate_cup', 'per_minute_rate_cup', 'min_fare_cup'] as const;
type Field = 'name_es' | (typeof FARES)[number] | 'max_passengers';
/** As typed: an empty price is an empty field, not a price of 0. */
type Draft = Record<Field, string>;

const MAX_PASSENGERS = 10;

/** What an INTEGER column holds. */
const MAX_AMOUNT = 2_147_483_647;

/**
 * A whole number from 0, or null: a price that cannot be read is never saved as something else. The
 * digits are checked first, because Number reads «1e-400» as 0 and «10.0000000000000001» as 10.
 */
function wholeNumber(typed: string): number | null {
  const digits = typed.trim();
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

export default function ServiceTypesPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // Writes to service_type_configs are super_admin-only (mig 00292). Mirror the RLS in the UI: a
  // regular admin's UPDATE filters to 0 rows without error and the edit silently reverts.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  const [configs, setConfigs] = useState<ServiceTypeConfig[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ServiceTypeConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingToggle, setPendingToggle] = useState<ServiceTypeConfig | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const beginRequest = useRequestGuard();

  const fetchConfigs = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const data = await adminService.getServiceTypeConfigs();
      if (!isLatest()) return;
      // Hide 'mensajeria'. Its row still exists and must stay active — the
      // clients query the slug — but its fares are dead: a delivery is priced
      // as the vehicle the rider picks (#419), so nothing is ever charged
      // with these numbers. Showing them invited two mistakes: reading them
      // as the delivery price, and toggling the row inactive, which breaks
      // the web estimate that expects the slug to resolve.
      setConfigs(data.filter((c) => c.slug !== 'mensajeria'));
    } catch (err) {
      if (isLatest()) setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginRequest]);

  useEffect(() => { void fetchConfigs(); }, [fetchConfigs]);

  function startEdit(config: ServiceTypeConfig) {
    setEditing(config);
    setDraft({
      name_es: config.name_es,
      base_fare_cup: String(config.base_fare_cup),
      per_km_rate_cup: String(config.per_km_rate_cup),
      per_minute_rate_cup: String(config.per_minute_rate_cup),
      min_fare_cup: String(config.min_fare_cup),
      max_passengers: String(config.max_passengers),
    });
    setFieldErrors({});
    setSaveError(null);
  }

  function change(field: Field, value: string) {
    setDraft((d) => (d ? { ...d, [field]: value } : d));
    setFieldErrors(({ [field]: _fixed, ...rest }) => rest);
    setSaveError(null);
  }

  async function handleSave() {
    if (!editing || !draft || saving) return;
    const updates: Partial<ServiceTypeConfig> = {};
    const errors: Partial<Record<Field, string>> = {};

    const name = draft.name_es.trim();
    if (!name) errors.name_es = t('service_types.error_name');
    // Two questions: did the person touch it (a stored «Moto » is not a change), and does it say anything new.
    else if (draft.name_es !== editing.name_es && name !== editing.name_es) updates.name_es = name;

    for (const field of followsMoto(editing) ? [] : FARES) {
      const value = wholeNumber(draft[field]);
      if (value === null) errors[field] = t('service_types.error_amount');
      else if (value > MAX_AMOUNT) errors[field] = t('service_types.error_amount_high', { max: formatCUP(MAX_AMOUNT) });
      else if (value !== editing[field]) updates[field] = value;
    }

    const passengers = wholeNumber(draft.max_passengers);
    if (passengers === null || passengers > MAX_PASSENGERS) {
      errors.max_passengers = t('service_types.error_passengers', { max: MAX_PASSENGERS });
    } else if (passengers !== editing.max_passengers) updates.max_passengers = passengers;

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      const first = (Object.keys(draft) as Field[]).find((field) => errors[field]);
      formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
      return;
    }
    if (Object.keys(updates).length === 0) {
      setEditing(null);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await adminService.updateServiceTypeConfig(editing.id, updates);
      // The table stays on screen while it is read again, so it says what was just saved.
      setConfigs((prev) => prev.map((c) => (c.id === editing.id ? { ...c, ...updates } : c)));
      setEditing(null);
      showToast('success', t('common.changes_saved'));
      void fetchConfigs();
    } catch (err) {
      setSaveError(err instanceof AppError && err.code === 'FX_UNAVAILABLE'
        ? t('pricing.rate_unavailable') : opsErrorMessage(err, t));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(config: ServiceTypeConfig) {
    try {
      await adminService.updateServiceTypeConfig(config.id, { is_active: !config.is_active });
      setConfigs((prev) => prev.map((c) => c.id === config.id ? { ...c, is_active: !config.is_active } : c));
      setPendingToggle(null);
      // A read still on its way is from before this change, and it may be bringing the prices that follow
      // one just saved: another one takes its place.
      void fetchConfigs();
    } catch (err) {
      // The question stays open: the same button tries again.
      showToast('error', opsErrorMessage(err, t));
    }
  }

  const columns: DataColumn<ServiceTypeConfig>[] = useMemo(() => {
    const price = (id: (typeof FARES)[number], label: string): DataColumn<ServiceTypeConfig> => ({
      id, header: t(label), cell: (c) => formatCUP(c[id]), align: 'right', mono: true,
    });
    return [
      {
        id: 'name',
        header: t('service_types.col_name'),
        primary: true,
        cell: (c) => (
          <>
            <span className="block font-medium">{c.name_es}</span>
            <span className="block font-mono text-2xs text-ink-muted">{c.slug}</span>
            {followsMoto(c) && <span className="block text-xs text-ink-muted">{t('pricing.follows_moto')}</span>}
          </>
        ),
      },
      price('base_fare_cup', 'service_types.col_base'),
      price('per_km_rate_cup', 'service_types.col_per_km'),
      price('per_minute_rate_cup', 'service_types.col_per_min'),
      price('min_fare_cup', 'service_types.col_min'),
      { id: 'passengers', header: t('service_types.col_passengers'), cell: (c) => c.max_passengers, align: 'right', mono: true },
      { id: 'active', header: t('service_types.col_active'), cell: (c) => <ActiveBadge active={c.is_active} /> },
    ];
  }, [t]);

  const field = (name: Field, label: string, hint?: string) => draft && (
    <DialogField
      name={name}
      label={t(label)}
      hint={hint}
      error={fieldErrors[name]}
      value={draft[name]}
      onChange={(value) => change(name, value)}
      disabled={saving}
      {...(name === 'name_es' ? { className: 'col-span-full' } : { type: 'number', inputMode: 'numeric' as const, min: 0, step: 1 })}
    />
  );

  return (
    <div>
      <SettingsHeader title={t('service_types.title')} description={t('service_types.description')} />

      {!superAdminLoading && !isSuperAdmin && (
        <p role="status" className="admin-card mb-5 border-amber-500/40 bg-amber-500/5 px-[16px] py-3 text-[0.8125rem] text-amber-800 dark:text-amber-400">
          {t('settings.super_admin_only')}
        </p>
      )}

      <DataTable<ServiceTypeConfig>
        columns={columns}
        rows={configs}
        keyField="id"
        // Only the first read: after a save the table stays while it is read again (TG-155).
        loading={loading && configs.length === 0}
        error={error}
        onRetry={() => void fetchConfigs()}
        empty={{ icon: Car, title: t('service_types.no_service_types') }}
        rowActions={isSuperAdmin ? [
          { label: t('common.edit'), onClick: startEdit, ariaLabel: (c) => `${t('common.edit')} ${c.name_es}` },
          { label: t('common.deactivate'), visible: (c) => c.is_active, onClick: setPendingToggle, ariaLabel: (c) => `${t('common.deactivate')} ${c.name_es}` },
          { label: t('common.activate'), visible: (c) => !c.is_active, onClick: setPendingToggle, ariaLabel: (c) => `${t('common.activate')} ${c.name_es}` },
        ] : undefined}
      />

      <AdminDialog
        open={!!editing}
        size="lg"
        title={t('service_types.edit_title', { name: editing?.name_es ?? '' })}
        description={editing && (followsMoto(editing) ? t('pricing.follows_moto') : t('service_types.edit_help'))}
        onClose={() => setEditing(null)}
        busy={saving}
        actions={
          <>
            <DialogButton onClick={() => setEditing(null)} disabled={saving}>{t('common.cancel')}</DialogButton>
            <DialogButton tone="primary" type="submit" form={formId} disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </DialogButton>
          </>
        }
      >
        <form
          ref={formRef}
          id={formId}
          noValidate
          onSubmit={(e) => { e.preventDefault(); void handleSave(); }}
          className="grid grid-cols-[repeat(auto-fit,minmax(min(13rem,100%),1fr))] gap-3"
        >
          {field('name_es', 'service_types.col_name')}
          {editing && !followsMoto(editing) && (
            <>
              {field('base_fare_cup', 'service_types.col_base')}
              {field('per_km_rate_cup', 'service_types.col_per_km', t('service_types.per_km_help'))}
              {field('per_minute_rate_cup', 'service_types.col_per_min')}
              {field('min_fare_cup', 'service_types.col_min', t('service_types.min_help'))}
            </>
          )}
          {field('max_passengers', 'service_types.col_passengers')}
          {saveError && <p role="alert" className="col-span-full text-sm text-red-700 dark:text-red-400">{saveError}</p>}
        </form>
      </AdminDialog>

      <AdminConfirmModal
        open={!!pendingToggle}
        title={pendingToggle
          ? t(pendingToggle.is_active ? 'service_types.deactivate_title' : 'service_types.activate_title', { name: pendingToggle.name_es })
          : ''}
        message={pendingToggle ? t(pendingToggle.is_active ? 'service_types.deactivate_confirm' : 'service_types.activate_confirm') : ''}
        confirmLabel={t(pendingToggle?.is_active ? 'common.deactivate' : 'common.activate')}
        variant={pendingToggle?.is_active ? 'danger' : 'default'}
        onConfirm={() => (pendingToggle ? toggleActive(pendingToggle) : undefined)}
        onCancel={() => setPendingToggle(null)}
      />
    </div>
  );
}
