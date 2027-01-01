'use client';

import { useState } from 'react';
import { authService, getSupabaseClient, useFeatureFlag } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatPhoneForDisplay, realEmail } from '@tricigo/utils';
import { EmailConfirmNotice } from '@/components/EmailConfirmNotice';
import { ProfileAvatar } from '@/components/ProfileAvatar';
import { WebSkeletonPage } from '@/components/WebSkeleton';
import { AccountPage } from '@/components/ui/AccountPage';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Group, List, Row } from '@/components/ui/Group';
import { Icon, type IconName } from '@/components/ui/Icon';
import styles from '@/components/ui/ui.module.css';
import { accountPhone } from '@/lib/accountPhone';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

const RECURRING_RIDES = '/profile/recurring-rides';

const MENU: { titleKey: string; items: { labelKey: string; href: string; icon: IconName }[] }[] = [
  {
    titleKey: 'profile.group_account',
    items: [
      { labelKey: 'profile.menu_edit', href: '/profile/edit', icon: 'pencil' },
      { labelKey: 'profile.menu_settings', href: '/profile/settings', icon: 'settings' },
      { labelKey: 'profile.menu_saved_locations', href: '/profile/saved-locations', icon: 'pin' },
      { labelKey: 'profile.menu_ride_preferences', href: '/profile/ride-preferences', icon: 'car' },
      { labelKey: 'profile.menu_recurring_rides', href: RECURRING_RIDES, icon: 'repeat' },
      { labelKey: 'profile.menu_devices', href: '/profile/devices', icon: 'phone' },
    ],
  },
  {
    titleKey: 'profile.group_safety',
    items: [
      { labelKey: 'profile.menu_safety', href: '/profile/safety', icon: 'shield' },
      { labelKey: 'profile.menu_trusted_contacts', href: '/profile/trusted-contacts', icon: 'people' },
      { labelKey: 'profile.menu_blocked_users', href: '/profile/blocked-users', icon: 'ban' },
    ],
  },
  {
    titleKey: 'profile.group_business',
    items: [
      { labelKey: 'profile.menu_corporate', href: '/profile/corporate', icon: 'building' },
      { labelKey: 'fleet.entry_title', href: '/profile/fleet', icon: 'people' },
    ],
  },
  {
    titleKey: 'profile.group_more',
    items: [
      { labelKey: 'profile.menu_referral', href: '/profile/referral', icon: 'gift' },
      { labelKey: 'profile.menu_support', href: '/support', icon: 'chat' },
      { labelKey: 'profile.menu_help', href: '/profile/help', icon: 'help' },
      { labelKey: 'profile.menu_about', href: '/profile/about', icon: 'info' },
      { labelKey: 'profile.menu_blog', href: '/blog', icon: 'document' },
    ],
  },
];

async function readSessionUser() {
  const { data: { session } } = await getSupabaseClient().auth.getSession();
  return session?.user ?? null;
}

/** The session does not carry the level, and keeps the phone and the name it was opened with. */
async function readAccount(userId: string) {
  const { data, error } = await getSupabaseClient().from('users').select('level, phone, full_name').eq('id', userId).single();
  if (error) throw error;
  return data as { level: string | null; phone: string | null; full_name: string | null };
}

async function readEmailStatus() {
  const status = await authService.getMyEmailStatus();
  // null: it could not be read. What an earlier read said stays.
  if (!status) throw new Error('email status not available');
  return status;
}

export default function ProfilePage() {
  const { t } = useTranslation('web');
  // "Viajes recurrentes" only while its switch is on, like the rider app (TG-93, TG-132).
  const recurringRidesEnabled = useFeatureFlag('recurring_rides_enabled');
  const { userId } = useSessionUserId();
  const session = useRead(userId, readSessionUser);
  // Without an answer the page still works: only the level is missing.
  const account = useRead(userId, readAccount);
  // The address can be confirmed in another tab or on the phone: read again
  // when this tab comes back, like the apps do on focus.
  const emailStatus = useRead(userId, readEmailStatus, { refresh: true });
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    // Go through authService rather than the raw client: it applies the
    // local scope (supabase-js defaults to 'global', which would also end
    // the session on the user's phone) and records the revocation row.
    try {
      await authService.signOut();
    } catch {
      // Never trap the user in a half-logged-out state: the page is left
      // either way.
    }
    window.location.href = '/';
  }

  const user = session.data;
  if (!user) return <WebSkeletonPage />;

  // An address typed into the profile lives in users.email and reaches the
  // session (auth.users) only once confirmed, so show the pending one.
  const unconfirmedEmail = emailStatus.data?.status === 'unconfirmed' ? emailStatus.data.email : null;
  const email = unconfirmedEmail ?? realEmail(user.email) ?? null;
  const storedPhone = accountPhone(account.data?.phone, user.phone);
  const phone = storedPhone ? formatPhoneForDisplay(storedPhone) : null;
  const name: string | undefined = user.user_metadata?.full_name || user.user_metadata?.name || account.data?.full_name;
  const level = account.data?.level;
  // Without a name the page is called by what the person signs in with, once.
  const title = name || phone || email || t('nav.profile');
  const contact = [phone, email].filter((line) => line && line !== title);

  return (
    <AccountPage
      title={title}
      back={null}
      media={<ProfileAvatar url={user.user_metadata?.avatar_url} name={name || ''} style={{ width: 80, height: 80 }} />}
      lead={
        <>
          {contact.map((line) => <div key={line}>{line}</div>)}
          {level && (
            <div className={styles.leadBadge}>
              <Badge tone="orange">
                <Icon name="star" size={13} />
                {t('profile.level', { level: t(`profile.level_${level}`, { ns: 'common', defaultValue: level }) })}
              </Badge>
            </div>
          )}
        </>
      }
    >
      {unconfirmedEmail && (
        <div className={styles.pageNotice}>
          <EmailConfirmNotice
            variant="field"
            email={unconfirmedEmail}
            linkSentAt={emailStatus.data?.linkSentAt ?? null}
            onLinkSent={emailStatus.reload}
          />
        </div>
      )}
      <nav aria-label={t('profile.menu_aria')}>
        {MENU.map((group) => (
          <Group key={group.titleKey} title={t(group.titleKey)}>
            <List>
              {group.items
                .filter((item) => item.href !== RECURRING_RIDES || recurringRidesEnabled)
                .map((item) => <Row key={item.href} icon={item.icon} title={t(item.labelKey)} href={item.href} />)}
            </List>
          </Group>
        ))}
      </nav>
      <div className={styles.pageEnd}>
        <Button look="danger" wide busy={loggingOut} onClick={() => { void handleLogout(); }}>
          {loggingOut ? t('profile.logging_out') : t('profile.logout')}
        </Button>
      </div>
    </AccountPage>
  );
}
