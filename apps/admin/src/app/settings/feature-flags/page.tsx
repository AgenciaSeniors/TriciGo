'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { FeatureFlag } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';
import { announceFeatureFlagsChanged } from '@/lib/menuFlags';

export default function FeatureFlagsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // ADM-002: feature flags include security-critical toggles
  // (KYC_ENABLED, RATE_LIMIT_ENABLED, etc). Mig 00292 requires
  // super_admin for INSERT/UPDATE/DELETE on this table.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  // null until a read works: a failed one is not "no flags".
  const [flags, setFlags] = useState<FeatureFlag[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [pendingFlag, setPendingFlag] = useState<FeatureFlag | null>(null);
  const closeConfirm = useCallback(() => setPendingFlag(null), []);

  // Extracted so the error banner's "Reintentar" can actually retry. It was
  // wired to `setError(null)` — the fetch lived inside the effect, so there
  // was nothing to call and the button only hid the error.
  // Only the last read counts, and none that a write overlapped: its answer can be of before
  // the write, and the switch went back to where it was. That one is asked again.
  const reads = useRef({ last: 0, pending: false, writes: 0 });
  const fetchFlags = useCallback(async () => {
    const mine = ++reads.current.last;
    const counts = () => mine === reads.current.last && reads.current.writes === 0;
    reads.current.pending = true;
    setLoading(true);
    setError(null);
    let found: FeatureFlag[] | null = null;
    let failure: string | null = null;
    try {
      found = await adminService.getFeatureFlags();
    } catch (err) {
      failure = getErrorMessage(err);
    }
    if (!counts()) return;
    reads.current.pending = false;
    if (found) setFlags(found);
    setError(failure);
    setLoading(false);
  }, []);
  const written = useCallback(async (write: () => Promise<void>) => {
    reads.current.writes += 1;
    try {
      await write();
    } finally {
      reads.current.writes -= 1;
      if (reads.current.writes === 0 && reads.current.pending) void fetchFlags();
    }
  }, [fetchFlags]);

  useEffect(() => { fetchFlags(); }, [fetchFlags]);

  async function handleToggle(flag: FeatureFlag) {
    if (!isSuperAdmin) {
      showToast('error', t('feature_flags.requires_super_admin'));
      return;
    }
    const newValue = !flag.value;
    setFlags((prev) => prev && prev.map((f) => f.id === flag.id ? { ...f, value: newValue } : f));
    try {
      await written(() => adminService.updateFeatureFlag(flag.id, { value: newValue }));
      announceFeatureFlagsChanged();
    } catch (err) {
      showToast('error', getErrorMessage(err));
      setFlags((prev) => prev && prev.map((f) => f.id === flag.id ? { ...f, value: !newValue } : f));
    }
  }

  async function handleCreate() {
    if (!newKey.trim()) return;
    if (!isSuperAdmin) {
      showToast('error', t('feature_flags.requires_super_admin'));
      return;
    }
    setCreating(true);
    try {
      await written(() => adminService.createFeatureFlag({
        key: newKey.trim().toLowerCase().replace(/\s+/g, '_'),
        value: false,
        description: newDesc.trim(),
      }));
      announceFeatureFlagsChanged();
      // There is one now, whatever the read that follows says.
      setFlags((prev) => (prev?.length ? prev : null));
      await fetchFlags();
      setNewKey('');
      setNewDesc('');
      setShowCreate(false);
    } catch (err) {
      // Error handled by UI
      showToast('error', 'Error al crear flag');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('feature_flags.title')}
        actions={(
            <button
              onClick={() => setShowCreate(!showCreate)}
              disabled={!isSuperAdmin}
              title={!isSuperAdmin ? t('feature_flags.requires_super_admin') : undefined}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {t('feature_flags.add_flag')}
            </button>
        )}
      />
      {error && (
        <AdminErrorBanner
          message={error}
          onRetry={fetchFlags}
          onDismiss={flags ? () => setError(null) : undefined}
        />
      )}

      {!superAdminLoading && !isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-4 mb-6 text-sm" role="status">
          {t('feature_flags.requires_super_admin')}
        </div>
      )}

      {showCreate && (
        <div className="admin-card p-6 mb-6">
          <div className="flex gap-4 items-end">
            <div className="flex-1">
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('feature_flags.label_key')}</label>
              <input
                className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm"
                placeholder={t('feature_flags.key_placeholder')}
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
              />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-ink-muted mb-1">{t('feature_flags.label_description')}</label>
              <input
                className="w-full px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm"
                placeholder={t('feature_flags.description_placeholder')}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
            </div>
            <button
              onClick={handleCreate}
              disabled={creating || !newKey.trim()}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50"
            >
              {t('common.create', { defaultValue: 'Crear' })}
            </button>
            <button
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 rounded-lg text-sm font-medium border border-line bg-surface text-ink hover:bg-surface-sunken"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {flags === null ? (
        loading && <SettingsSkeleton />
      ) : flags.length === 0 ? (
        <div className="admin-card p-8 text-center">
          <p className="text-ink-subtle">{t('feature_flags.no_flags')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {flags.map((flag) => (
            <div
              key={flag.id}
              className="admin-card p-5 flex items-center justify-between"
            >
              <div>
                <p className="font-mono text-sm font-medium text-ink">{flag.key}</p>
                <p className="text-sm text-ink-muted mt-0.5">{flag.description || t('feature_flags.no_description')}</p>
              </div>
              <button
                onClick={() => setPendingFlag(flag)}
                role="switch"
                aria-checked={flag.value}
                aria-label={flag.key}
                disabled={!isSuperAdmin}
                title={!isSuperAdmin ? t('feature_flags.requires_super_admin') : undefined}
                className={`relative w-12 h-6 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                  flag.value ? 'bg-primary-500' : 'bg-line-strong'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                    flag.value ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      )}

      <AdminConfirmModal
        open={!!pendingFlag}
        title={
          pendingFlag?.value
            ? t('feature_flags.turn_off_title', { defaultValue: 'Apagar {{key}}', key: pendingFlag.key })
            : t('feature_flags.turn_on_title', { defaultValue: 'Encender {{key}}', key: pendingFlag?.key ?? '' })
        }
        message={[
          pendingFlag?.description,
          pendingFlag?.value
            ? t('feature_flags.turn_off_confirm', { defaultValue: 'La función se apaga para todas las personas que usan TriciGo, sin publicar una versión nueva.' })
            : t('feature_flags.turn_on_confirm', { defaultValue: 'La función se enciende para todas las personas que usan TriciGo, sin publicar una versión nueva.' }),
        ]
          .filter(Boolean)
          .join('\n\n')}
        confirmLabel={
          pendingFlag?.value
            ? t('feature_flags.turn_off', { defaultValue: 'Apagar' })
            : t('feature_flags.turn_on', { defaultValue: 'Encender' })
        }
        cancelLabel={t('common.cancel')}
        variant="warning"
        onConfirm={async () => {
          if (!pendingFlag) return;
          setPendingFlag(null);
          await handleToggle(pendingFlag);
        }}
        onCancel={closeConfirm}
      />
    </div>
  );
}
