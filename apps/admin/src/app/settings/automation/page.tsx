'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useToast } from '@/components/ui/AdminToast';
import { useBriefly } from '@/hooks/useBriefly';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';

type ConfigEntry = { key: string; value: string };

interface AutomationRule {
  enabledKey: string;
  titleKey: string;
  descKey: string;
  /** Absent when the rule has no number to set. */
  threshold?: { key: string; label: string };
}

const RULES: AutomationRule[] = [
  {
    // No threshold: auto-admin approves on the five verified documents alone. The face score
    // gate was removed (CC-04) and its key deleted in 00790 (TG-138).
    enabledKey: 'auto_approve_drivers_enabled',
    titleKey: 'automation.driver_approval',
    descKey: 'automation.driver_approval_desc',
  },
  {
    enabledKey: 'auto_resolve_fraud_enabled',
    titleKey: 'automation.fraud_resolve',
    descKey: 'automation.fraud_resolve_desc',
    threshold: { key: 'auto_resolve_fraud_hours', label: 'automation.hours' },
  },
];

/**
 * Is this automation rule on?
 *
 * Deliberately accepts BOTH the boolean and the string, mirroring
 * `supabase/functions/auto-admin/index.ts:37` — the code that actually
 * decides whether the rule fires. These keys are seeded as jsonb strings
 * (`'"false"'`, migration 00061) but written back as raw strings and read
 * through `JSON.parse`, so the same key can legitimately arrive here as
 * `true` or `'true'` depending on how it was last written.
 *
 * The screen previously compared `configs[key] === 'true'` against the
 * PARSED value, which is a boolean — so a rule that was ON rendered as OFF,
 * and the toggle recomputed the same wrong value and re-wrote 'true',
 * making it impossible to switch a rule off from a freshly loaded page
 * while toasting "Guardado". The server disagreed and kept running it.
 */
function isOn(value: unknown): boolean {
  return value === true || value === 'true';
}

export default function AutomationPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // ADM-002: platform_config writes are super_admin-only (mig 00292).
  // Mirror the RLS in the UI so regular admins don't get silent no-ops.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  // `unknown`, not `string`: the loader below runs `JSON.parse` on each
  // value, so a jsonb string like "true" arrives here as a BOOLEAN. Typing
  // this as `Record<string, string>` was the lie that let `=== 'true'`
  // compile while never being true.
  const [configs, setConfigs] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  // The rules were not read. They are not drawn then: "off" would be a guess, and the switch
  // writes the opposite of what it shows.
  const [readError, setReadError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useBriefly<string>(3000);

  const load = useCallback(async () => {
    setLoading(true);
    setReadError(null);
    try {
      const data = await adminService.getPlatformConfig();
      const vals: Record<string, string> = {};
      data.forEach((c: ConfigEntry) => {
        try {
          vals[c.key] = JSON.parse(c.value);
        } catch {
          vals[c.key] = c.value;
        }
      });
      setConfigs(vals);
    } catch (err) {
      setReadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function saveConfig(key: string, value: string) {
    setSavingKey(key);
    setSavedKey(null);
    try {
      // Raw value (no JSON.stringify): matches how these keys are stored in
      // prod and how platform-config/page.tsx writes them.
      await adminService.updatePlatformConfig(key, value);
      setConfigs((prev) => ({ ...prev, [key]: value }));
      setSavedKey(key);
      showToast('success', t('automation.saved'));
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setSavingKey(null);
    }
  }

  function toggleEnabled(key: string) {
    const current = isOn(configs[key]);
    saveConfig(key, current ? 'false' : 'true');
  }

  function saveThreshold(key: string, value: string) {
    const num = Number(value.trim());
    if (value.trim() === '' || !Number.isFinite(num) || num <= 0) {
      showToast('error', t('automation.threshold_invalid', { defaultValue: 'El valor debe ser un número mayor que 0' }));
      return;
    }
    saveConfig(key, String(num));
  }

  function handleThresholdChange(key: string, value: string) {
    setConfigs((prev) => ({ ...prev, [key]: value }));
  }

  if (loading) {
    return (
      <div>
        <SettingsHeader title={t('automation.title')} description={t('automation.subtitle')} />
        <SettingsSkeleton />
      </div>
    );
  }

  if (readError) {
    return (
      <div>
        <SettingsHeader title={t('automation.title')} description={t('automation.subtitle')} />
        <AdminErrorBanner title={t('common.load_error')} message={readError} onRetry={() => void load()} />
      </div>
    );
  }

  return (
    <div>
      <SettingsHeader title={t('automation.title')} description={t('automation.subtitle')} />

      {!superAdminLoading && !isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-4 mb-6 text-sm" role="status">
          {t('platform_config.requires_super_admin', {
            defaultValue:
              'Solo super_admin puede modificar esta configuración. Tu cuenta puede consultar los valores actuales pero no guardarlos.',
          })}
        </div>
      )}

      <div className="space-y-4">
        {RULES.map((rule) => {
          const enabled = isOn(configs[rule.enabledKey]);
          const threshold = rule.threshold;
          const thresholdVal = threshold ? String(configs[threshold.key] ?? '') : '';

          return (
            <div
              key={rule.enabledKey}
              className={`rounded-2xl p-6 border shadow-elev-1 transition-colors ${
                enabled
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : 'bg-surface-elevated border-line'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1">
                  <h3 className="font-bold text-lg text-ink">
                    {t(rule.titleKey)}
                  </h3>
                  <p className="text-sm text-ink-muted mt-1">
                    {t(rule.descKey)}
                  </p>
                </div>

                {/* Toggle */}
                <button
                  onClick={() => toggleEnabled(rule.enabledKey)}
                  disabled={savingKey === rule.enabledKey || !isSuperAdmin}
                  title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                  role="switch"
                  aria-checked={enabled}
                  aria-label={t(rule.titleKey)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:cursor-not-allowed ${
                    enabled ? 'bg-green-500' : 'bg-line-strong'
                  } ${savingKey === rule.enabledKey || !isSuperAdmin ? 'opacity-50' : ''}`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 rounded-full bg-white shadow transform transition-transform ${
                      enabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Threshold setting */}
              {threshold && (
                <div className="mt-4 flex items-center gap-3">
                  <label className="text-sm text-ink-muted">
                    {t(threshold.label)}:
                  </label>
                  <input
                    type="number"
                    aria-label={t(threshold.label)}
                    className="w-24 px-3 py-1.5 border border-line bg-surface text-ink rounded-lg text-sm font-mono text-right"
                    disabled={!isSuperAdmin || savingKey === threshold.key}
                    value={thresholdVal}
                    onChange={(e) => handleThresholdChange(threshold.key, e.target.value)}
                  />
                  <button
                    onClick={() => saveThreshold(threshold.key, thresholdVal)}
                    disabled={savingKey === threshold.key || !isSuperAdmin}
                    title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {savingKey === threshold.key ? t('automation.saving') : t('common.save')}
                  </button>
                  {savedKey === threshold.key && (
                    <span className="text-xs text-green-700 dark:text-green-600">{t('automation.saved')}</span>
                  )}
                </div>
              )}

              {/* Status indicator */}
              <div className="mt-3">
                <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-0.5 rounded-full ${
                  enabled ? 'bg-green-100 text-green-700' : 'bg-surface-sunken text-ink-muted'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${enabled ? 'bg-green-500' : 'bg-ink-subtle'}`} />
                  {enabled ? t('automation.enabled') : t('automation.disabled')}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
