'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import Link from 'next/link';
import { adminService } from '@tricigo/api/services/admin';
import { serverNowMs } from '@tricigo/api/serverClock';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { formatAdminClock12, formatAdminTime } from '@/lib/formatDate';
import { canOpenPanelPath, menuRole } from '@tricigo/utils/adminPanelAccess';
import { weatherLabel } from '@/lib/labels';
import { usePanelRole } from '@/lib/panelRole';
import { usePanelCan } from '@/lib/usePanelCan';
import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';

interface WeatherStatus {
  condition: string;
  description: string;
  temp: number;
  multiplier: number;
  lastCheck: string | null;
  surgeActive: boolean;
  manualUntil: string | null;
  manualMultiplier: number;
  manualAvailable: boolean;
}

/** How long the "Está lloviendo" button declares rain (TG-168: it turns itself off after 2 h). */
const MANUAL_RAIN_HOURS = 2;

/** What new rides pay now, as get_weather_surge() computes it (00775): the higher of the two, 1 to 3. */
function effectiveMultiplier(enabled: boolean, w: WeatherStatus | null, manualOn: boolean): number {
  if (!enabled || !w) return 1;
  const manual = manualOn ? w.manualMultiplier : 1;
  return Math.min(Math.max(w.multiplier ?? 1, manual, 1), 3);
}

const CONDITION_EMOJI: Record<string, string> = {
  clear: '☀️',
  clouds: '☁️',
  drizzle: '🌦️',
  rain: '🌧️',
  heavy_rain: '🌧️',
  storm: '⛈️',
  extreme: '🌪️',
  cold: '🥶',
  disabled: '🚫',
};

export default function WeatherPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { isSuperAdmin } = useIsSuperAdmin();
  const { role } = usePanelRole();
  const { can } = usePanelCan();
  // Before 00775 is applied the button would only fail: it stays hidden until the server has it.
  const [rpcMissing, setRpcMissing] = useState(false);
  // The operator opens this page from the menu, not from the settings it cannot open.
  const canOpenSettings = canOpenPanelPath(menuRole(role), '/settings');
  const canOpenPlatformConfig = canOpenPanelPath(menuRole(role), '/settings/platform-config');
  const [area, setArea] = useState('habana');
  const [areaWeather, setAreaWeather] = useState<Array<WeatherStatus & { area: string; name: string }>>([]);
  const weather = areaWeather.find(w => w.area === area) ?? null;
  const [enabled, setEnabled] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // The value the dialog offers to set, fixed when it opens: the page refreshes itself every 30 s.
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const closeConfirm = useCallback(() => setPendingEnabled(null), []);
  // The manual rain the dialog offers: on for MANUAL_RAIN_HOURS, or off. Fixed when it opens.
  const [pendingRain, setPendingRain] = useState<'on' | 'off' | null>(null);
  const closeRain = useCallback(() => setPendingRain(null), []);
  const canDeclareRain = can('weather.rain') && weather?.manualAvailable === true && !rpcMissing;
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Reads can answer in another order than they were asked, and one asked before a write brings what
  // was there before it. Only one asked after the last that counted, and after the last write, counts.
  const reads = useRef({ asked: 0, settled: 0 });
  const counts = (read: number) => {
    if (read <= reads.current.settled) return false;
    reads.current.settled = read;
    return true;
  };
  const written = () => { reads.current.settled = reads.current.asked; };

  // A failed read changes nothing on screen but the notice: the values and their time are still
  // those of the last read that worked. Without one, the page shows no state to act on.
  const refresh = useCallback(async () => {
    const read = ++reads.current.asked;
    try {
      const [w, configs] = await Promise.all([
        adminService.getAreaWeatherStatuses(),
        adminService.getPlatformConfig(),
      ]);
      if (!counts(read)) return;
      setAreaWeather(w);
      const enabledRaw = configs.find((c) => c.key === 'weather_surge_enabled')?.value;
      setEnabled(!(enabledRaw != null && /false/i.test(String(enabledRaw))));
      setLastUpdated(new Date());
      setReadError(null);
    } catch (err) {
      if (counts(read)) setReadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(refresh, 30000);
    return () => clearInterval(interval);
  }, [autoRefresh, refresh]);

  async function applyEnabled(next: boolean) {
    setPendingEnabled(null);
    setSaving(true);
    try {
      await adminService.updatePlatformConfig('weather_surge_enabled', String(next));
      written();
      setEnabled(next);
      showToast('success', t('platform_config.saved', { defaultValue: 'Guardado' }));
      await refresh();
    } catch {
      showToast('error', t('platform_config.error_saving', { defaultValue: 'Error al guardar' }));
    } finally {
      setSaving(false);
    }
  }

  async function applyRain(next: 'on' | 'off') {
    setPendingRain(null);
    setSaving(true);
    try {
      const { until, multiplier } = await adminService.setManualRainSurge(next === 'on' ? MANUAL_RAIN_HOURS : 0, area);
      written();
      // What the server answered, in case the read that follows fails.
      setAreaWeather(prev => prev.map(w => w.area === area ? { ...w, manualUntil: until, manualMultiplier: multiplier } : w));
      showToast('success', t('platform_config.saved', { defaultValue: 'Guardado' }));
      await refresh();
    } catch (err) {
      if ((err as { code?: unknown } | null)?.code === 'RPC_MISSING') {
        setRpcMissing(true);
        return;
      }
      showToast('error', t('platform_config.error_saving', { defaultValue: 'Error al guardar' }));
    } finally {
      setSaving(false);
    }
  }

  const emoji = weather ? (CONDITION_EMOJI[weather.condition] ?? '🌤️') : '🌤️';
  // It ends by itself, also while the page cannot read: the server compares it with its own clock.
  const manualUntil = weather?.manualUntil ?? null;
  const [endedRain, setEndedRain] = useState<string | null>(null);
  useEffect(() => {
    if (!manualUntil) return;
    const timer = setTimeout(() => setEndedRain(manualUntil), Math.min(Math.max(0, Date.parse(manualUntil) - serverNowMs()), 2 ** 31 - 1)); // the longest a timer can wait
    return () => clearTimeout(timer);
  }, [manualUntil]);
  const manualOn = manualUntil !== null && manualUntil !== endedRain;
  const effective = effectiveMultiplier(enabled, weather, manualOn);
  const active = effective > 1;
  const manualMultiplier = weather?.manualMultiplier ?? 1.7;

  return (
    <div>
      <SettingsHeader
        showBack={canOpenSettings}
        title={t('weather.title', { defaultValue: 'Clima: tarifa por mal tiempo' })}
        description={t('weather.subtitle', { defaultValue: 'El mal tiempo sube la tarifa según la zona de recogida. Revisa La Habana y Matanzas, o declara lluvia en la zona que elijas.' })}
        actions={(
          <>
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} className="rounded" />
              {t('weather.auto_refresh', { defaultValue: 'Auto-actualizar' })}
            </label>
            <button
              onClick={refresh}
              aria-label={t('panel_settings.refresh')}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 transition-colors"
            >
              {loading ? t('weather.refreshing', { defaultValue: 'Actualizando...' }) : '↻'}
            </button>
          </>
        )}
      />

      {readError && (
        <AdminErrorBanner
          title={t('common.load_error')}
          message={readError}
          onRetry={() => { setReadError(null); setLoading(true); void refresh(); }}
        />
      )}

      {lastUpdated && (
        <p className="text-xs text-ink-subtle mb-4">
          {t('weather.last_updated', { defaultValue: 'Última actualización' })}: {formatAdminTime(lastUpdated)}
        </p>
      )}

      {/* TG-155: a skeleton on the first load only; later refreshes keep what is shown. */}
      {loading && !lastUpdated && <SettingsSkeleton rows={3} />}

      {areaWeather.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4" role="group" aria-label={t('weather.pick_area')}>
          {areaWeather.map(w => (
            <button key={w.area} type="button" aria-pressed={area === w.area}
              disabled={saving || pendingRain !== null} onClick={() => setArea(w.area)}
              className={'admin-card p-4 text-left border-2 disabled:opacity-50 ' + (area === w.area ? 'border-primary-500' : 'border-transparent')}>
              <span className="font-semibold">{w.name}</span>
              <span className="ml-3 text-sm">{effectiveMultiplier(enabled, w, !!w.manualUntil && Date.parse(w.manualUntil) > serverNowMs()).toFixed(2)}x</span>
            </button>
          ))}
        </div>
      )}

      {/* Weather status card */}
      {weather && (
        <div data-testid="weather-card" className={`rounded-xl border-2 p-5 mb-6 ${active ? 'bg-surface-elevated border-sky-500/40' : 'bg-emerald-500/10 border-emerald-500/30'}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-4xl" aria-hidden="true">{emoji}</span>
              <div>
                <h3 className="font-semibold text-ink">{t('weather.current', { defaultValue: 'Clima actual' })}</h3>
                <p className="text-sm text-ink-muted">{weatherLabel(t, weather.condition, weather.description)}</p>
                {weather.temp > 0 && (
                  <p className="text-xs text-ink-subtle">{t('weather.temp', { defaultValue: 'Temperatura' })}: {weather.temp}°C</p>
                )}
              </div>
            </div>
            <div className="text-right">
              <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-bold ${active ? 'bg-sky-500/10 text-sky-700 dark:text-sky-400' : 'bg-green-100 text-green-700'}`}>
                {effective.toFixed(2)}x
              </span>
              <p className={`text-xs mt-1 ${active ? 'text-sky-700 dark:text-sky-400' : 'text-green-700 dark:text-green-600'}`}>
                {active
                  ? t('weather.surge_active', { defaultValue: 'Recargo por mal tiempo activo' })
                  : t('weather.surge_inactive', { defaultValue: 'Sin recargo (tiempo normal)' })}
              </p>
              {enabled && manualOn && weather.manualUntil && (
                <p className="text-xs text-sky-700 dark:text-sky-400 mt-1">
                  {t('weather.manual_status', {
                    defaultValue: 'Lluvia declarada a mano hasta las {{time}}',
                    time: formatAdminClock12(weather.manualUntil),
                  })}
                </p>
              )}
              {weather.lastCheck && (
                <p className="text-xs text-ink-subtle mt-1">
                  {t('weather.last_check', { defaultValue: 'Último chequeo' })}: {formatAdminTime(weather.lastCheck)}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Rain declared by hand (TG-168, 00775) */}
      {canDeclareRain && lastUpdated && (
        <div className="admin-card p-4 mb-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold text-ink">{t('weather.manual_title', { defaultValue: 'Lluvia a mano' })}</h3>
              <p className="text-sm text-ink-subtle">
                {!enabled
                  ? t('weather.manual_blocked', { defaultValue: 'El recargo por mal tiempo está desactivado: mientras siga así, la lluvia a mano no sube la tarifa.' })
                  : manualOn && weather?.manualUntil
                    ? t('weather.manual_on', {
                        defaultValue: 'Prendida hasta las {{time}}: los viajes nuevos cuestan ×{{mult}}. Se apaga sola.',
                        time: formatAdminClock12(weather.manualUntil),
                        // What is charged now: a higher automatic surcharge wins over the manual one.
                        mult: effective,
                      })
                    : t('weather.manual_off', {
                        defaultValue: 'Si está lloviendo y el recargo no se prendió solo, préndelo: durante {{hours}} horas los viajes nuevos cuestan al menos ×{{mult}}, y después se apaga solo.',
                        mult: manualMultiplier,
                        hours: MANUAL_RAIN_HOURS,
                      })}
              </p>
            </div>
            <button
              onClick={() => setPendingRain(manualOn ? 'off' : 'on')}
              disabled={saving || !enabled}
              className={`shrink-0 px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                manualOn ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              {manualOn
                ? t('weather.manual_turn_off', { defaultValue: 'Apagar' })
                : t('weather.manual_turn_on', { defaultValue: 'Está lloviendo' })}
            </button>
          </div>
        </div>
      )}

      <AdminConfirmModal
        open={pendingRain !== null}
        title={
          pendingRain === 'on'
            ? t('weather.manual_on_title', { defaultValue: 'Declarar lluvia' })
            : t('weather.manual_off_title', { defaultValue: 'Apagar la lluvia a mano' })
        }
        message={
          pendingRain === 'on'
            ? t('weather.manual_on_confirm', {
                defaultValue: 'Los viajes nuevos con recogida en {{area}} cuestan al menos ×{{mult}} hasta las {{time}}, y después se apaga solo. Si el clima ya marca un recargo más alto, queda el más alto. Los viajes ya pedidos conservan su precio.',
                mult: manualMultiplier,
                area: weather?.name ?? area,
                time: formatAdminClock12(new Date(Date.now() + MANUAL_RAIN_HOURS * 3_600_000)),
              })
            : t('weather.manual_off_confirm', {
                defaultValue: 'Los viajes nuevos vuelven al recargo que marque el clima. Los viajes ya pedidos conservan su precio.',
              })
        }
        confirmLabel={
          pendingRain === 'on'
            ? t('weather.manual_turn_on', { defaultValue: 'Está lloviendo' })
            : t('weather.manual_turn_off', { defaultValue: 'Apagar' })
        }
        cancelLabel={t('common.cancel')}
        variant="warning"
        onConfirm={async () => {
          if (pendingRain !== null) await applyRain(pendingRain);
        }}
        onCancel={closeRain}
      />

      {/* Enable / disable */}
      {lastUpdated && (
      <div className="admin-card p-4 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-ink">{t('weather.enabled_title', { defaultValue: 'Recargo por mal tiempo' })}</h3>
            <p className="text-sm text-ink-subtle">
              {enabled
                ? t('weather.enabled_on', { defaultValue: 'Activado: la tarifa sube cuando el tiempo es malo.' })
                : t('weather.enabled_off', { defaultValue: 'Desactivado: la tarifa nunca sube por el tiempo.' })}
            </p>
          </div>
          <button
            onClick={() => setPendingEnabled(!enabled)}
            disabled={saving || !isSuperAdmin}
            title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede cambiar esto' }) : undefined}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              enabled ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-primary-500 text-white hover:bg-primary-600'
            }`}
          >
            {enabled
              ? t('weather.disable', { defaultValue: 'Desactivar' })
              : t('weather.enable', { defaultValue: 'Activar' })}
          </button>
        </div>
      </div>
      )}

      <AdminConfirmModal
        open={pendingEnabled !== null}
        title={
          pendingEnabled
            ? t('weather.enable_title', { defaultValue: 'Activar el recargo por mal tiempo' })
            : t('weather.disable_title', { defaultValue: 'Desactivar el recargo por mal tiempo' })
        }
        message={
          pendingEnabled
            ? t('weather.enable_confirm', {
                defaultValue: 'Los viajes nuevos aplican el recargo del clima de su zona de recogida. Fuera de las zonas de servicio no se cobra recargo por lluvia.',
              })
            : t('weather.disable_confirm', {
                defaultValue: 'Los viajes nuevos dejan de tener recargo en todo el país, aunque haya mal tiempo. Los viajes ya pedidos conservan su precio.',
              })
        }
        confirmLabel={
          pendingEnabled ? t('weather.enable', { defaultValue: 'Activar' }) : t('weather.disable', { defaultValue: 'Desactivar' })
        }
        cancelLabel={t('common.cancel')}
        variant="warning"
        onConfirm={async () => {
          if (pendingEnabled !== null) await applyEnabled(pendingEnabled);
        }}
        onCancel={closeConfirm}
      />

      {/* Tuning note */}
      {canOpenPlatformConfig && (
        <div className="admin-card p-4">
          <p className="text-sm text-ink-muted">
            {t('weather.tuning_note', { defaultValue: 'El recargo de la lluvia a mano, el umbral de frío extremo y su recargo se ajustan en Configuración de plataforma. Los recargos automáticos son fijos: llovizna ×1.3, lluvia ×1.7, lluvia fuerte ×2, tormenta ×2.2.' })}
          </p>
          <Link href="/settings/platform-config" className="mt-2 inline-block text-sm text-primary-500 hover:underline">
            {t('weather.go_to_config', { defaultValue: 'Ir a Configuración de plataforma' })} &rarr;
          </Link>
        </div>
      )}
    </div>
  );
}
