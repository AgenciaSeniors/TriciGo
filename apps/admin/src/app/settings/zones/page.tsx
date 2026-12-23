'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { Zone } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { SettingsHeader, SettingsSkeletonRow } from '@/components/panel/SettingsHeader';

// No 'surge' label: zone surge was dropped in 00376 and 00790 moved the last such zone to
// 'operational' (TG-138). An unknown type shows its raw value.
const TYPE_BADGE: Record<string, string> = {
  operational: 'bg-green-100 text-green-700',
  restricted: 'bg-red-100 text-red-700',
};

const TYPE_LABEL_KEY: Record<string, string> = {
  operational: 'zones.type_operational',
  restricted: 'zones.type_restricted',
};

type ZoneRow = Omit<Zone, 'boundary'>;

export default function ZonesPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [zones, setZones] = useState<ZoneRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ name: string }>({ name: '' });
  const [saving, setSaving] = useState(false);

  // Extracted so the error banner's "Reintentar" can actually retry. It was
  // wired to `setError(null)` — the fetch lived inside the effect, so there
  // was nothing to call and the button only hid the error, behaving
  // identically to the × beside it.
  const fetchZones = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setZones(await adminService.getZones());
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchZones(); }, [fetchZones]);

  function startEdit(zone: ZoneRow) {
    setEditingId(zone.id);
    setEditForm({ name: zone.name });
  }

  async function handleSave() {
    if (!editingId) return;
    setSaving(true);
    try {
      await adminService.updateZone(editingId, editForm);
      const data = await adminService.getZones();
      setZones(data);
      setEditingId(null);
    } catch (err) {
      // Error handled by UI
      showToast('error', 'Error al guardar');
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(zone: ZoneRow) {
    try {
      await adminService.updateZone(zone.id, { is_active: !zone.is_active });
      setZones((prev) => prev.map((z) => z.id === zone.id ? { ...z, is_active: !z.is_active } : z));
    } catch (err) {
      // The comment here used to read "Error handled by UI" — no UI handled it.
      showToast('error', getErrorMessage(err));
    }
  }

  return (
    <div>
      <Link href="/settings" aria-label="Back to settings" className="text-sm text-primary-500 hover:underline mb-4 inline-block">
        &larr; {t('settings.back_to_settings')}
      </Link>
      {error && (
        <AdminErrorBanner
          message={error}
          onRetry={fetchZones}
          onDismiss={() => setError(null)}
        />
      )}
      <SettingsHeader title={t('zones.title')} description={t('zones.map_note')} />

      <div className="admin-card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-surface-sunken border-b border-line">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('zones.col_name')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('zones.col_type')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('zones.col_active')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <SettingsSkeletonRow colSpan={4} />
            ) : zones.length === 0 ? (
              <tr>
                <td colSpan={4} className="text-center py-12 text-ink-subtle">
                  {t('zones.no_zones')}
                </td>
              </tr>
            ) : (
              zones.map((z) => (
                <tr key={z.id} className="border-b border-line hover:bg-surface-sunken">
                  <td className="px-4 py-3 font-medium">
                    {editingId === z.id ? (
                      <input
                        aria-label={t('zones.col_name')}
                        className="w-40 px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                      />
                    ) : z.name}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${TYPE_BADGE[z.type] ?? 'bg-surface-sunken text-ink-muted'}`}>
                      {TYPE_LABEL_KEY[z.type] ? t(TYPE_LABEL_KEY[z.type]!) : z.type}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleActive(z)}
                      aria-label={z.is_active ? `${t('common.deactivate', { defaultValue: 'Deactivate' })} ${z.name}` : `${t('common.activate', { defaultValue: 'Activate' })} ${z.name}`}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        z.is_active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'
                      }`}
                    >
                      {z.is_active ? t('common.active') : t('common.inactive')}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    {editingId === z.id ? (
                      <div className="flex gap-2">
                        <button
                          onClick={handleSave}
                          disabled={saving}
                          className="px-3 py-1 rounded-lg text-xs font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50"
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
                        onClick={() => startEdit(z)}
                        className="text-sm text-primary-500 hover:underline"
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
