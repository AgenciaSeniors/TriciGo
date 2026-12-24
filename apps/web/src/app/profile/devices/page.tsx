'use client';

import { useEffect, useRef, useState } from 'react';
import { authService, deviceService, type KnownDevice } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { List, Row } from '@/components/ui/Group';
import { CardMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { describeUserAgent, getWebDeviceId } from '@/lib/webDevice';

const PLATFORMS: Record<string, string> = { android: 'Android', ios: 'iOS' };

export default function DevicesPage() {
  const { t, i18n } = useTranslation();
  const { userId } = useSessionUserId();
  const devices = useRead(userId, () => deviceService.listMyDevices(), { refresh: true });
  const [thisBrowser, setThisBrowser] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const { confirm, dialog } = useConfirmDialog();
  // The removed row leaves the page with the focus in it.
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { setThisBrowser(getWebDeviceId()); }, []);

  function browserLabel(userAgent: string | null): string {
    const { browser, system } = describeUserAgent(userAgent);
    if (browser && system) return t('web.browser_on', { browser, system });
    return browser ?? system ?? t('web.browser_generic');
  }

  // A browser registers its user agent as the model: show "Chrome en Windows".
  function nameOf(device: KnownDevice): string {
    if (device.platform === 'web') return browserLabel(device.model);
    return device.model || PLATFORMS[device.platform ?? ''] || t('devices.unknown');
  }

  function detailOf(device: KnownDevice): string {
    const system = device.platform === 'web' ? null : [PLATFORMS[device.platform ?? ''], device.os_version].filter(Boolean).join(' ');
    const seen = t('devices.last_seen', {
      when: formatProfileDate(device.last_seen_at, i18n.language, {
        day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
      }),
    });
    return [system, seen].filter(Boolean).join(' · ');
  }

  async function handleRevoke(device: KnownDevice) {
    const sure = await confirm({
      title: t('devices.revoke_confirm_title'),
      message: t('web.revoke_device_confirm', { device: nameOf(device) }),
      confirmLabel: t('devices.revoke'),
      destructive: true,
    });
    if (!sure) return;
    setActionError(null);
    setRemoving(device.id);
    try {
      await deviceService.revokeDevice(device.id);
      devices.change((now) => now.filter((other) => other.id !== device.id));
      titleRef.current?.focus();
    } catch (err) {
      console.error('Error revoking device:', err);
      setActionError(t('devices.revoke_error'));
    } finally {
      setRemoving(null);
    }
  }

  async function handleSignOutAll() {
    const sure = await confirm({
      title: t('devices.sign_out_all_confirm_title'),
      message: t('web.sign_out_all_confirm'),
      confirmLabel: t('devices.sign_out_all_button'),
      destructive: true,
    });
    if (!sure) return;
    setActionError(null);
    setLeaving(true);
    try {
      // Global scope: this is the one action where the user explicitly
      // asked to end sessions everywhere. The plain `signOut()` is
      // local-only by design.
      await authService.signOutAllDevices();
    } catch (err) {
      // Leaving here would read as done while the other sessions stay open.
      console.error('Error signing out everywhere:', err);
      setLeaving(false);
      setActionError(t('web.sign_out_all_error'));
      return;
    }
    window.location.href = '/';
  }

  const list = devices.data;
  return (
    <AccountPage title={t('devices.title')} lead={t('web.devices_subtitle')} titleRef={titleRef}>
      {dialog}
      {devices.failed ? (
        <WebErrorState title={t('web:account.devices_load_error')} description={t('devices.error_desc')} onRetry={devices.reload} retrying={devices.busy} />
      ) : !list ? (
        <WebSkeletonRows count={3} />
      ) : list.length === 0 ? (
        <CardMessage>{t('devices.empty')}</CardMessage>
      ) : (
        <List>
          {list.map((device) => {
            const name = nameOf(device);
            const current = thisBrowser !== null && device.device_id === thisBrowser;
            return (
              <Row
                key={device.id}
                icon={device.platform === 'web' ? 'monitor' : 'phone'}
                title={name}
                detail={detailOf(device)}
                state={current && <Badge tone="orange">{t('devices.this_device')}</Badge>}
                end={
                  <IconButton
                    icon="trash"
                    label={`${t('devices.revoke')}: ${name}`}
                    busy={removing !== null}
                    onClick={() => { void handleRevoke(device); }}
                  />
                }
              />
            );
          })}
        </List>
      )}

      {list && thisBrowser && !list.some((device) => device.device_id === thisBrowser) && (
        <p className={styles.groupNote}>
          {t('web.devices_this_browser_unlisted', { browser: browserLabel(navigator.userAgent) })}
        </p>
      )}

      <div className={styles.pageEnd}>
        <Button look="danger" wide busy={leaving} onClick={() => { void handleSignOutAll(); }}>
          {leaving ? t('web.signing_out_all') : t('devices.sign_out_all_button')}
        </Button>
        {actionError && <FormMessage tone="error">{actionError}</FormMessage>}
        <p className={styles.groupNote}>{t('web.sign_out_all_hint')}</p>
      </div>
    </AccountPage>
  );
}
