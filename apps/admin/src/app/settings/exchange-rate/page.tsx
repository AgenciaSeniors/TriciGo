'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { ExchangeRate } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';
import { useBriefly } from '@/hooks/useBriefly';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';

/** "+12.5", "-3" or "0": how much the rate moves, so that an extra digit stands out. */
function percentChange(from: number, to: number): string {
  if (!from) return '0';
  const pct = Math.round(((to - from) / from) * 1000) / 10;
  return `${pct > 0 ? '+' : ''}${pct.toLocaleString('es-CU')}`;
}

/** The table has no current rate: `.single()` answers PGRST116. Any other error is a failed read. */
function hasNoRow(err: unknown): boolean {
  const { code, details } = (err ?? {}) as { code?: unknown; details?: unknown };
  return code === 'PGRST116' && /\b0 rows\b/.test(String(details));
}

export default function ExchangeRatePage() {
  const { t } = useTranslation('admin');
  // The server accepts a rate set by hand only from a super admin (00866).
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  // null until a read works: "there is no rate" is only said when the table answered so.
  const [rates, setRates] = useState<{ current: ExchangeRate | null; history: ExchangeRate[] } | null>(null);
  const currentRate = rates?.current ?? null;
  const [readError, setReadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualRate, setManualRate] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useBriefly<true>(3000);
  const [error, setError] = useState<string | null>(null);
  const [pendingRate, setPendingRate] = useState<number | null>(null);
  const closeConfirm = useCallback(() => setPendingRate(null), []);

  const load = useCallback(async (): Promise<boolean> => {
    setLoading(true);
    setReadError(null);
    try {
      const [current, history] = await Promise.all([
        adminService.getExchangeRate().catch((err: unknown) => {
          if (hasNoRow(err)) return null;
          throw err;
        }),
        adminService.getExchangeRateHistory(30),
      ]);
      setRates({ current, history });
      return true;
    } catch (err) {
      setReadError(getErrorMessage(err));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function askManualRate() {
    const rate = Number(manualRate);
    if (!rate || rate <= 0) {
      setError(t('exchange_rate.error_invalid_rate'));
      return;
    }
    // AUD-002: sanity bound mirroring the DB CHECK (00445) so a typo can't ×N every fare.
    if (rate < 100 || rate > 5000) {
      setError(t('exchange_rate.error_rate_out_of_range'));
      return;
    }
    setError(null);
    setPendingRate(rate);
  }

  async function handleSetManualRate(rate: number) {
    setPendingRate(null);
    setSaving(true);
    setError(null);
    setSavedMsg(null);

    try {
      await adminService.setManualExchangeRate(rate);
      setManualRate('');
      // The rate is saved. If it cannot be read again, the one on screen is no longer the current one.
      if (!(await load())) setRates(null);
      setSavedMsg(true);
    } catch (err) {
      // Whoever stopped being a super admin with the page open: the server refuses, and it says why.
      const refused = (err as { details?: unknown } | null)?.details === 'exchange_rate_super_admin_only';
      setError(t(refused ? 'exchange_rate.super_admin_only' : 'exchange_rate.error_saving'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SettingsHeader title={t('exchange_rate.title')} description={t('exchange_rate.subtitle')} />

      {readError && (
        <AdminErrorBanner title={t('common.load_error')} message={readError} onRetry={() => void load()} />
      )}

      {loading && !rates ? (
        <SettingsSkeleton />
      ) : (
        <>
          {/* Current Rate Card */}
          {rates && (
          <div className="admin-card p-6 mb-6">
            <h2 className="text-lg font-bold mb-4">{t('exchange_rate.current_rate')}</h2>
            {currentRate ? (
              <div className="flex items-center gap-6">
                <div className="text-4xl font-bold text-primary-600">
                  {Number(currentRate.usd_cup_rate).toLocaleString('es-CU')} CUP
                </div>
                <div className="text-ink-muted">
                  <p className="text-sm">1 USD = {Number(currentRate.usd_cup_rate).toLocaleString('es-CU')} CUP</p>
                  <p className="text-sm">1 TriciCoin = 1 CUP</p>
                  <p className="text-xs text-ink-subtle mt-1">
                    {t('exchange_rate.source')}: {currentRate.source === 'eltoque_api' ? 'ElToque API' : t('exchange_rate.manual')}
                  </p>
                  <p className="text-xs text-ink-subtle">
                    {t('exchange_rate.updated_at')}: {formatAdminDate(currentRate.fetched_at)}
                  </p>
                  {(() => {
                    // FX audit Tema A: surface a frozen feed. Threshold mirrors the
                    // exchange_rate_max_age_hours config default (24h).
                    const ageH = (Date.now() - new Date(currentRate.fetched_at).getTime()) / 3_600_000;
                    const stale = ageH > 24;
                    return (
                      <span
                        className={`inline-block mt-2 text-xs px-2 py-0.5 rounded-full ${
                          stale ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                        }`}
                      >
                        {stale
                          ? t('exchange_rate.stale', { defaultValue: 'Desactualizado' })
                          : t('exchange_rate.fresh', { defaultValue: 'Al día' })}
                        {' · '}
                        {Math.max(0, Math.round(ageH))}h
                      </span>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <p className="text-ink-subtle">{t('exchange_rate.no_rate')}</p>
            )}
          </div>
          )}

          {/* Manual Override */}
          <div className="admin-card p-6 mb-6">
            <h2 className="text-lg font-bold mb-4">{t('exchange_rate.manual_override')}</h2>
            <p className="text-sm text-ink-muted mb-4">{t('exchange_rate.manual_override_desc')}</p>
            {!superAdminLoading && !isSuperAdmin && (
              <p className="text-sm font-medium text-ink">{t('exchange_rate.super_admin_only')}</p>
            )}
            {isSuperAdmin && (
            <div className="flex items-center gap-3">
              <span className="text-sm text-ink-muted whitespace-nowrap">1 USD =</span>
              <input
                type="number"
                step="1"
                min="100"
                max="5000"
                aria-label={t('exchange_rate.manual_rate_input', { defaultValue: 'Exchange rate in CUP per USD' })}
                className="w-32 px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm text-right font-mono"
                placeholder="520"
                value={manualRate}
                onChange={(e) => setManualRate(e.target.value)}
              />
              <span className="text-sm text-ink-muted">CUP</span>
              <button
                onClick={askManualRate}
                disabled={saving || !manualRate}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {saving ? t('common.saving') : t('exchange_rate.set_rate')}
              </button>
            </div>
            )}
            {savedMsg && (
              <p className="text-sm text-green-700 dark:text-green-600 mt-2 flex items-center gap-1">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                {t('exchange_rate.rate_saved')}
              </p>
            )}
            {error && (
              <p className="text-sm text-red-600 mt-2">{error}</p>
            )}
          </div>

          <AdminConfirmModal
            open={pendingRate !== null}
            title={t('exchange_rate.confirm_title', { defaultValue: 'Cambiar la tasa de cambio' })}
            message={[
              currentRate && pendingRate !== null
                ? t('exchange_rate.confirm_change', {
                    defaultValue: '1 USD pasa de {{from}} a {{to}} CUP ({{change}} %).',
                    from: Number(currentRate.usd_cup_rate).toLocaleString('es-CU'),
                    to: pendingRate.toLocaleString('es-CU'),
                    change: percentChange(Number(currentRate.usd_cup_rate), pendingRate),
                  })
                : t('exchange_rate.confirm_new', {
                    defaultValue: '1 USD pasa a valer {{to}} CUP.',
                    to: (pendingRate ?? 0).toLocaleString('es-CU'),
                  }),
              t('exchange_rate.confirm_effect', {
                defaultValue:
                  'Cambian enseguida las tarifas de los viajes nuevos y lo que acredita cada recarga. Esta noche se recalculan con esta tasa los saldos de las billeteras. Si la actualización automática está encendida, el próximo dato de elTOQUE la reemplaza.',
              }),
            ].join('\n\n')}
            confirmLabel={t('exchange_rate.confirm_button', { defaultValue: 'Cambiar la tasa' })}
            cancelLabel={t('common.cancel')}
            variant="warning"
            onConfirm={async () => {
              if (pendingRate !== null) await handleSetManualRate(pendingRate);
            }}
            onCancel={closeConfirm}
          />

          {/* Rate History */}
          {rates && (
          <div className="admin-card p-6">
            <h2 className="text-lg font-bold mb-4">{t('exchange_rate.history')}</h2>
            {rates.history.length === 0 ? (
              <p className="text-ink-subtle text-center py-4">{t('exchange_rate.no_history')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th className="py-2 px-3 font-medium text-ink-muted">{t('exchange_rate.col_date')}</th>
                      <th className="py-2 px-3 font-medium text-ink-muted">{t('exchange_rate.col_rate')}</th>
                      <th className="py-2 px-3 font-medium text-ink-muted">{t('exchange_rate.col_source')}</th>
                      <th className="py-2 px-3 font-medium text-ink-muted">{t('exchange_rate.col_status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rates.history.map((rate) => (
                      <tr key={rate.id} className="border-b border-line hover:bg-surface-sunken">
                        <td className="py-2 px-3 text-ink-muted">{formatAdminDate(rate.fetched_at)}</td>
                        <td className="py-2 px-3 font-mono font-medium">
                          {Number(rate.usd_cup_rate).toLocaleString('es-CU')} CUP
                        </td>
                        <td className="py-2 px-3">
                          <span className={`text-xs px-2 py-0.5 rounded-full ${
                            rate.source === 'eltoque_api'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {rate.source === 'eltoque_api' ? 'ElToque' : t('exchange_rate.manual')}
                          </span>
                        </td>
                        <td className="py-2 px-3">
                          {rate.is_current && (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700">
                              {t('exchange_rate.active')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}
        </>
      )}
    </div>
  );
}
