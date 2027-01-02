'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { createBrowserClient } from '@/lib/supabase-server';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { SettingsHeader, SettingsSkeletonRow } from '@/components/panel/SettingsHeader';

type City = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  timezone: string;
  // The table stores the bounding box as four columns (00067); there is no
  // `bounds` column. The screen used to read `city.bounds`, which `select('*')`
  // never returns, so the Límites cell said "sin configurar" for every city —
  // all 15 of which do have bounds set.
  bounds_ne_lat: number | null;
  bounds_ne_lng: number | null;
  bounds_sw_lat: number | null;
  bounds_sw_lng: number | null;
  created_at: string;
  /** Absent when the rides could not be counted: unknown, not 0. */
  rides_count?: number;
};

/** A city has a usable bounding box only when all four corners are set. */
function hasBounds(city: City): boolean {
  return (
    city.bounds_ne_lat !== null && city.bounds_ne_lng !== null &&
    city.bounds_sw_lat !== null && city.bounds_sw_lng !== null
  );
}

export default function CitiesPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // null until a read works: a failed one is not "no cities".
  const [cities, setCities] = useState<City[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ name: string; timezone: string }>({ name: '', timezone: '' });
  const [saving, setSaving] = useState(false);
  // "Activo" is not cosmetic: the rides_enforce_active_city trigger refuses every new ride picked
  // up in an inactive city (TG-138). The switch asks first and says so.
  const [pendingToggle, setPendingToggle] = useState<City | null>(null);

  const fetchCities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const supabase = createBrowserClient();

      // Fetch cities
      const { data: citiesData, error: citiesError } = await supabase
        .from('cities')
        .select('*')
        .order('name');

      if (citiesError) throw citiesError;

      // Fetch rides count per city
      const { data: rideCounts, error: ridesError } = await supabase
        .from('rides')
        .select('city_id');

      // Count rides per city
      const countMap = new Map<string, number>();
      if (rideCounts) {
        for (const r of rideCounts) {
          if (r.city_id) {
            countMap.set(r.city_id, (countMap.get(r.city_id) ?? 0) + 1);
          }
        }
      }

      const enriched = (citiesData ?? []).map((c: any) => ({
        ...c,
        rides_count: ridesError ? undefined : countMap.get(c.id) ?? 0,
      }));

      setCities(enriched);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCities();
  }, [fetchCities]);

  async function toggleActive(city: City) {
    try {
      const supabase = createBrowserClient();
      const { error } = await supabase
        .from('cities')
        .update({ is_active: !city.is_active })
        .eq('id', city.id);

      if (error) throw error;
      setCities((prev) => prev && prev.map((c) => c.id === city.id ? { ...c, is_active: !c.is_active } : c));
    } catch (err) {
      // The comment here used to read "Error handled by UI" — no UI handled
      // it. The badge stayed put and nothing was said, so a failed toggle was
      // indistinguishable from a click that never registered.
      showToast('error', getErrorMessage(err));
    }
  }

  function startEdit(city: City) {
    setEditingId(city.id);
    setEditForm({ name: city.name, timezone: city.timezone });
  }

  async function handleSave() {
    if (!editingId) return;
    setSaving(true);
    try {
      const supabase = createBrowserClient();
      const { error } = await supabase
        .from('cities')
        .update({ name: editForm.name, timezone: editForm.timezone })
        .eq('id', editingId);

      if (error) throw error;
      // Saved: the row says so even if the read that follows fails.
      setCities((prev) => prev && prev.map((c) => c.id === editingId ? { ...c, ...editForm } : c));
      await fetchCities();
      setEditingId(null);
    } catch (err) {
      // Error handled by UI
      showToast('error', t('cities.error_saving'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SettingsHeader title={t('cities.title')} />
      {error && (
        <AdminErrorBanner
          message={error}
          onRetry={fetchCities}
          onDismiss={cities ? () => setError(null) : undefined}
        />
      )}

      <div className="admin-card overflow-x-auto">
        <table className="w-full text-sm min-w-[700px]">
          <thead className="bg-surface-sunken border-b border-line">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_name')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_slug')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_timezone')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_rides')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_bounds')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('cities.col_active')}</th>
              <th className="text-left px-4 py-3 font-medium text-ink-muted">{t('common.actions', { defaultValue: 'Acciones' })}</th>
            </tr>
          </thead>
          <tbody>
            {cities === null && loading ? (
              <SettingsSkeletonRow colSpan={7} />
            ) : cities === null ? (
              <tr>
                <td colSpan={7} className="text-center py-12 text-ink-muted">{t('common.load_error')}</td>
              </tr>
            ) : cities.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center py-12 text-ink-subtle">
                  {t('cities.no_cities', { defaultValue: 'No hay ciudades configuradas' })}
                </td>
              </tr>
            ) : (
              cities.map((city) => (
                <tr key={city.id} className="border-b border-line hover:bg-surface-sunken">
                  <td className="px-4 py-3">
                    {editingId === city.id ? (
                      <input
                        type="text"
                        aria-label={t('cities.col_name')}
                        className="w-full px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
                        value={editForm.name}
                        onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                      />
                    ) : (
                      <span className="font-medium text-ink">{city.name}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-muted font-mono text-xs">{city.slug}</td>
                  <td className="px-4 py-3">
                    {editingId === city.id ? (
                      <input
                        type="text"
                        aria-label={t('cities.col_timezone')}
                        className="w-40 px-2 py-1 border border-line bg-surface text-ink rounded text-sm"
                        value={editForm.timezone}
                        onChange={(e) => setEditForm((f) => ({ ...f, timezone: e.target.value }))}
                      />
                    ) : (
                      <span className="text-ink-muted text-xs">{city.timezone}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-muted">{city.rides_count ?? t('panel_view.not_available')}</td>
                  <td className="px-4 py-3 text-ink-subtle text-xs">
                    {hasBounds(city) ? t('cities.bounds_configured') : t('cities.bounds_none')}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setPendingToggle(city)}
                      aria-label={`${t(city.is_active ? 'cities.deactivate' : 'cities.activate')} ${city.name}`}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        city.is_active ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-surface-sunken text-ink-muted'
                      }`}
                    >
                      {city.is_active ? t('common.active', { defaultValue: 'Activa' }) : t('common.inactive', { defaultValue: 'Inactiva' })}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    {editingId === city.id ? (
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
                          disabled={saving}
                          className="px-3 py-1 rounded-lg text-xs font-medium border border-line bg-surface text-ink hover:bg-surface-sunken disabled:opacity-50"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => startEdit(city)}
                        // The answer of the row being saved closes the editor: it must be that row's.
                        disabled={saving}
                        className="text-sm text-primary-500 hover:underline disabled:opacity-50"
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

      <AdminConfirmModal
        open={!!pendingToggle}
        title={pendingToggle
          ? t(pendingToggle.is_active ? 'cities.deactivate_title' : 'cities.activate_title', { name: pendingToggle.name })
          : ''}
        message={pendingToggle
          ? t(pendingToggle.is_active ? 'cities.deactivate_confirm' : 'cities.activate_confirm', { name: pendingToggle.name })
          : ''}
        confirmLabel={t(pendingToggle?.is_active ? 'cities.deactivate' : 'cities.activate')}
        cancelLabel={t('common.cancel')}
        variant={pendingToggle?.is_active ? 'danger' : 'default'}
        onConfirm={() => {
          const city = pendingToggle;
          setPendingToggle(null);
          if (city) void toggleActive(city);
        }}
        onCancel={() => setPendingToggle(null)}
      />
    </div>
  );
}
