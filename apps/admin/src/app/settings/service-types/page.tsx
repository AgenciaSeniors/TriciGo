'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { adminService } from '@tricigo/api/services/admin';
import { AppError } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { ServiceTypeConfig } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { SettingsHeader, SettingsSkeletonRow } from '@/components/panel/SettingsHeader';

/** The server writes the bicycle's prices from the moto's (00780). */
const followsMoto = (config: ServiceTypeConfig) => config.slug === 'bicicleta_envio';

export default function ServiceTypesPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // Writes to service_type_configs are super_admin-only (mig 00292).
  // Mirror the RLS in the UI: a regular admin's UPDATE filters to 0 rows
  // without error and the edit silently reverts.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  const [configs, setConfigs] = useState<ServiceTypeConfig[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<ServiceTypeConfig>>({});
  const [saving, setSaving] = useState(false);

  // Extracted so the error banner's "Reintentar" can actually retry. It was
  // wired to `setError(null)` — the fetch lived inside the effect, so there
  // was nothing to call and the button only hid the error.
  const fetchConfigs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminService.getServiceTypeConfigs();
      // Hide 'mensajeria'. Its row still exists and must stay active — the
      // clients query the slug — but its fares are dead: a delivery is priced
      // as the vehicle the rider picks (#419), so nothing is ever charged
      // with these numbers. Showing them invited two mistakes: reading them
      // as the delivery price, and toggling the row inactive, which breaks
      // the web estimate that expects the slug to resolve.
      setConfigs(data.filter((c) => c.slug !== 'mensajeria'));
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchConfigs(); }, [fetchConfigs]);

  function startEdit(config: ServiceTypeConfig) {
    setEditingId(config.id);
    setEditForm({
      name_es: config.name_es,
      name_en: config.name_en,
      ...(followsMoto(config) ? {} : {
        base_fare_cup: config.base_fare_cup,
        per_km_rate_cup: config.per_km_rate_cup,
        per_minute_rate_cup: config.per_minute_rate_cup,
        min_fare_cup: config.min_fare_cup,
      }),
      max_passengers: config.max_passengers,
    });
  }

  async function handleSave() {
    if (!editingId) return;
    // Mirror the pricing create-form validation: never persist negative fares.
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
      const original = configs.find((row) => row.id === editingId);
      for (const field of fareFields) {
        if (original && updates[field] === original[field]) delete updates[field];
      }
      await adminService.updateServiceTypeConfig(editingId, updates);
      // Refetch through the shared loader so the 'mensajeria' filter is
      // applied. This used to call the service directly and assign the raw
      // list, so the deliberately-hidden row reappeared after any save —
      // exactly the situation the comment in fetchConfigs warns about.
      await fetchConfigs();
      setEditingId(null);
    } catch (err) {
      showToast('error', err instanceof AppError && err.code === 'FX_UNAVAILABLE'
        ? t('pricing.rate_unavailable') : getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(config: ServiceTypeConfig) {
    try {
      await adminService.updateServiceTypeConfig(config.id, { is_active: !config.is_active });
      setConfigs((prev) => prev.map((c) => c.id === config.id ? { ...c, is_active: !c.is_active } : c));
    } catch (err) {
      // The comment here used to read "Error handled by UI" — no UI handled it.
      showToast('error', getErrorMessage(err));
    }
  }

  function cupInput(field: keyof ServiceTypeConfig) {
    const labelMap: Record<string, string> = {
      base_fare_cup: t('service_types.col_base'),
      per_km_rate_cup: t('service_types.col_per_km'),
      per_minute_rate_cup: t('service_types.col_per_min'),
      min_fare_cup: t('service_types.col_min'),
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
      <Link href="/settings" aria-label="Back to settings" className="text-sm text-primary-500 hover:underline mb-4 inline-block">
        &larr; {t('settings.back_to_settings')}
      </Link>
      {error && (
        <AdminErrorBanner
          message={error}
          onRetry={fetchConfigs}
          onDismiss={() => setError(null)}
        />
      )}
      <SettingsHeader title={t('service_types.title')} />

      {!superAdminLoading && !isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-4 mb-6 text-sm" role="status">
          {t('platform_config.requires_super_admin', {
            defaultValue:
              'Solo super_admin puede modificar esta configuración. Tu cuenta puede consultar los valores actuales pero no guardarlos.',
          })}
        </div>
      )}

      <div className="bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-xl px-4 py-3 mb-6 text-sm">
        {t('pricing.usd_anchor_note', {
          defaultValue:
            'Los precios están anclados en USD. Editas el valor en CUP de hoy y queda guardado su equivalente en dólares; el CUP se recalcula solo con la tasa de ElToque para que la inflación no afecte nuestro ingreso.',
        })}
      </div>

      <div className="admin-card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-sunken border-b border-line">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_slug')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_name_es')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_base')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_per_km')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_per_min')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_min')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_passengers')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('service_types.col_active')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {loading && configs.length === 0 ? (
              <SettingsSkeletonRow colSpan={9} />
            ) : configs.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-12 text-ink-subtle">
                  {t('service_types.no_service_types')}
                </td>
              </tr>
            ) : (
              configs.map((c) => (
                <tr key={c.id} className="border-b border-line hover:bg-surface-sunken">
                  <td className="px-4 py-3 font-mono text-xs">{c.slug}</td>
                  <td className="px-4 py-3">
                    {editingId === c.id ? (
                      <input
                        aria-label={t('service_types.col_name_es')}
                        className="w-32 px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
                        value={editForm.name_es ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, name_es: e.target.value }))}
                      />
                    ) : c.name_es}
                    {followsMoto(c) && <p className="text-xs text-ink-muted">{t('pricing.follows_moto')}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id && !followsMoto(c) ? cupInput('base_fare_cup') : formatCUP(c.base_fare_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id && !followsMoto(c) ? cupInput('per_km_rate_cup') : formatCUP(c.per_km_rate_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id && !followsMoto(c) ? cupInput('per_minute_rate_cup') : formatCUP(c.per_minute_rate_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id && !followsMoto(c) ? cupInput('min_fare_cup') : formatCUP(c.min_fare_cup)}
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id ? (
                      <input
                        type="number"
                        aria-label={t('service_types.col_passengers')}
                        className="w-14 px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
                        value={editForm.max_passengers ?? 1}
                        onChange={(e) => setEditForm((f) => ({ ...f, max_passengers: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                        min={0}
                        max={10}
                      />
                    ) : c.max_passengers}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleActive(c)}
                      disabled={!isSuperAdmin}
                      aria-label={c.is_active ? `${t('common.deactivate', { defaultValue: 'Deactivate' })} ${c.slug}` : `${t('common.activate', { defaultValue: 'Activate' })} ${c.slug}`}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium disabled:cursor-not-allowed ${
                        c.is_active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'
                      }`}
                    >
                      {c.is_active ? t('common.active') : t('common.inactive')}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    {editingId === c.id ? (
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
                          className="px-3 py-1 rounded-lg text-xs font-medium border border-line bg-surface text-ink hover:bg-surface-sunken"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => startEdit(c)}
                        disabled={!isSuperAdmin}
                        title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                        className="text-sm text-primary-500 hover:underline disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
                      >
                        {t('common.edit')}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
