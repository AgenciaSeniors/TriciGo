'use client';

import { useCallback, useEffect, useState } from 'react';
import { BackToSettings } from '@/components/settings/BackToSettings';
import { adminService } from '@tricigo/api/services/admin';
import { useTranslation } from '@tricigo/i18n';
import type { ExchangeRate } from '@tricigo/types';
import { cubaTimeZone } from '@tricigo/utils';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { useBriefly } from '@/hooks/useBriefly';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';

/** "+12.5", "-3" or "0": how much the rate moves, so that an extra digit stands out. */
function percentChange(from: number, to: number): string {
  if (!from) return '0';
  const pct = Math.round(((to - from) / from) * 1000) / 10;
  return `${pct > 0 ? '+' : ''}${pct.toLocaleString('es-CU')}`;
}

export default function ExchangeRatePage() {
  const { t } = useTranslation('admin');
  // The server accepts a rate set by hand only from a super admin (00866).
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  const [currentRate, setCurrentRate] = useState<ExchangeRate | null>(null);
  const [history, setHistory] = useState<ExchangeRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [manualRate, setManualRate] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useBriefly<true>(3000);
  const [error, setError] = useState<string | null>(null);
  const [pendingRate, setPendingRate] = useState<number | null>(null);
  const closeConfirm = useCallback(() => setPendingRate(null), []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [rate, hist] = await Promise.all([
          adminService.getExchangeRate(),
          adminService.getExchangeRateHistory(30),
        ]);
        if (!cancelled) {
          setCurrentRate(rate);
          setHistory(hist);
        }
      } catch (err) {
        // Error handled by UI
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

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
      // Refresh data
      const [newRate, newHist] = await Promise.all([
        adminService.getExchangeRate(),
        adminService.getExchangeRateHistory(30),
      ]);
      setCurrentRate(newRate);
      setHistory(newHist);
      setManualRate('');
      setSavedMsg(true);
    } catch {
      setError(t('exchange_rate.error_saving'));
    } finally {
      setSaving(false);
    }
  }

  function formatDate(iso: string) {
    return new Date(iso).toLocaleString('es-CU', {
      timeZone: cubaTimeZone(iso),
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return (
    <div>
      <BackToSettings />
      <h1 className="text-3xl font-bold mb-2">{t('exchange_rate.title')}</h1>
      <p className="text-ink-muted mb-6">{t('exchange_rate.subtitle')}</p>

      {loading ? (
        <p className="text-ink-subtle">{t('common.loading')}</p>
      ) : (
        <>
          {/* Current Rate Card */}
          <div className="bg-surface-elevated rounded-xl p-6 shadow-sm border border-line mb-6">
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
                    {t('exchange_rate.updated_at')}: {formatDate(currentRate.fetched_at)}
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

          {/* Manual Override */}
          <div className="bg-surface-elevated rounded-xl p-6 shadow-sm border border-line mb-6">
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
          <div className="bg-surface-elevated rounded-xl p-6 shadow-sm border border-line">
            <h2 className="text-lg font-bold mb-4">{t('exchange_rate.history')}</h2>
            {history.length === 0 ? (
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
                    {history.map((rate) => (
                      <tr key={rate.id} className="border-b border-line hover:bg-surface-sunken">
                        <td className="py-2 px-3 text-ink-muted">{formatDate(rate.fetched_at)}</td>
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
        </>
      )}
    </div>
  );
}
