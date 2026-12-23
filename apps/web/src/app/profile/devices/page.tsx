'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { deviceService, authService, type KnownDevice } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { describeUserAgent, getWebDeviceId } from '@/lib/webDevice';
import { formatProfileDate } from '@/lib/profileDate';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';

export default function DevicesPage() {
  const { t, i18n } = useTranslation();
  const [devices, setDevices] = useState<KnownDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [currentDeviceId, setCurrentDeviceId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  // Questions and errors on the page, not in confirm() / alert() (TG-135).
  const { confirm, dialog } = useConfirmDialog();
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentDeviceId(getWebDeviceId());
  }, []);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await deviceService.listMyDevices();
      setDevices(rows);
      setError(false);
    } catch (err) {
      console.error('Error loading devices:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  function browserLabel(userAgent: string | null): string {
    const { browser, system } = describeUserAgent(userAgent);
    if (browser && system) return t('web.browser_on', { browser, system });
    return browser ?? system ?? t('web.browser_generic');
  }

  // A browser registers its user agent as the model: show "Chrome en Windows".
  function deviceLabel(device: KnownDevice): string {
    if (device.platform === 'web') return browserLabel(device.model);
    return [device.model, device.platform].filter(Boolean).join(' · ') || t('devices.unknown');
  }

  async function handleRevoke(device: KnownDevice) {
    const ok = await confirm({
      title: t('devices.revoke_confirm_title'),
      message: t('web.revoke_device_confirm', { device: deviceLabel(device) }),
      confirmLabel: t('devices.revoke'),
      destructive: true,
    });
    if (!ok) return;
    setActionError(null);
    try {
      await deviceService.revokeDevice(device.id);
      await loadDevices();
    } catch (err) {
      console.error('Error revoking device:', err);
      setActionError(t('devices.revoke_error'));
    }
  }

  async function handleSignOutAll() {
    const ok = await confirm({
      title: t('devices.sign_out_all_confirm_title'),
      message: t('web.sign_out_all_confirm'),
      confirmLabel: t('devices.sign_out_all_button'),
      destructive: true,
    });
    if (!ok) return;
    setActionError(null);
    setLoggingOut(true);
    try {
      // Global scope: this is the one action where the user explicitly
      // asked to end sessions everywhere. The plain `signOut()` is
      // local-only by design.
      await authService.signOutAllDevices();
    } catch (err) {
      // Leaving here would read as done while the other sessions stay open.
      console.error('Error signing out everywhere:', err);
      setLoggingOut(false);
      setActionError(t('web.sign_out_all_error'));
      return;
    }
    window.location.href = '/';
  }

  const DeleteIcon = () => (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
    </svg>
  );

  const DeviceIcon = () => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1.5rem' }}>
        <Link href="/profile" aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('devices.title')}</h1>
      </div>

      <p style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', margin: '0 0 1.5rem' }}>
        {t('web.devices_subtitle')}
      </p>
      {dialog}

      {loading ? (
        <p style={{ color: 'var(--text-tertiary)', textAlign: 'center', padding: '2rem 0' }}>
          {t('web.loading_devices')}
        </p>
      ) : error ? (
        <div style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          padding: '2rem 1.25rem',
          textAlign: 'center',
          marginBottom: '1.5rem',
        }}>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-tertiary)', margin: '0 0 1rem' }}>
            {t('devices.error_title')}
          </p>
          <button
            onClick={loadDevices}
            style={{
              padding: '0.65rem 1.25rem', background: 'transparent', color: 'var(--primary-text)',
              border: '1px solid var(--primary)', borderRadius: '0.5rem', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
            }}
          >
            {t('retry')}
          </button>
        </div>
      ) : devices.length === 0 ? (
        <div style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          padding: '2rem 1.25rem',
          textAlign: 'center',
          marginBottom: '1.5rem',
        }}>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-tertiary)', margin: 0 }}>
            {t('devices.empty')}
          </p>
        </div>
      ) : (
        <div style={{
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          overflow: 'hidden',
          marginBottom: '1.5rem',
        }}>
          {devices.map((device, index) => {
            const title = deviceLabel(device);
            const isCurrent = currentDeviceId != null && device.device_id === currentDeviceId;
            return (
              <div
                key={device.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '1rem 1.25rem',
                  borderBottom: index < devices.length - 1 ? '1px solid var(--border-light)' : 'none',
                }}
              >
                <div style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: 'var(--bg-page)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginRight: '1rem',
                  color: 'var(--primary-text)',
                  flexShrink: 0,
                }}>
                  <DeviceIcon />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{title}</p>
                    {isCurrent && (
                      <span style={{
                        fontSize: '0.7rem',
                        fontWeight: 600,
                        color: 'var(--primary-text)',
                        background: 'rgba(255,77,0,0.1)',
                        borderRadius: '0.4rem',
                        padding: '0.1rem 0.45rem',
                        flexShrink: 0,
                      }}>
                        {t('devices.this_device')}
                      </span>
                    )}
                  </div>
                  {device.os_version && device.platform !== 'web' && (
                    <p style={{ margin: '0.2rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>{device.os_version}</p>
                  )}
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.78rem', color: 'var(--text-tertiary)' }}>
                    {t('devices.last_seen', {
                      when: formatProfileDate(device.last_seen_at, i18n.language, {
                        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
                      }),
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { void handleRevoke(device); }}
                  aria-label={`${t('devices.revoke')}: ${title}`}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '0.5rem', flexShrink: 0, minWidth: 44, minHeight: 44 }}
                >
                  <DeleteIcon />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {!loading && !error && currentDeviceId && !devices.some((d) => d.device_id === currentDeviceId) && (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 1.5rem' }}>
          {t('web.devices_this_browser_unlisted', { browser: browserLabel(navigator.userAgent) })}
        </p>
      )}

      {actionError && <div style={{ marginBottom: '1rem' }}><FormMessage tone="error">{actionError}</FormMessage></div>}

      {/* Sign out everywhere */}
      <button
        type="button"
        onClick={() => { void handleSignOutAll(); }}
        disabled={loggingOut}
        style={{
          display: 'block', width: '100%', padding: '0.875rem',
          background: 'transparent', color: '#e53e3e', border: '1px solid #e53e3e',
          borderRadius: '0.75rem', fontSize: '0.95rem', fontWeight: 600,
          cursor: loggingOut ? 'not-allowed' : 'pointer',
          opacity: loggingOut ? 0.6 : 1,
        }}
      >
        {loggingOut
          ? t('web.signing_out_all')
          : t('devices.sign_out_all_button')}
      </button>
      <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0.5rem 0 0', textAlign: 'center' }}>
        {t('web.sign_out_all_hint')}
      </p>
    </main>
  );
}
