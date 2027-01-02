'use client';

import { useRef, useState } from 'react';
import { authService, customerService, getSupabaseClient, notificationService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { PaymentMethod } from '@tricigo/types';
import { FormMessage } from '@/components/FormField';
import { AccountPage } from '@/components/ui/AccountPage';
import { ButtonLink } from '@/components/ui/Button';
import { ChoiceRow, Choices } from '@/components/ui/Choice';
import { Group, List } from '@/components/ui/Group';
import type { IconName } from '@/components/ui/Icon';
import { SwitchRow } from '@/components/ui/Switch';
import { WebErrorState } from '@/components/WebErrorState';
import { WebPushGroup } from '@/components/WebPushGroup';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { useLatestSave } from '@/lib/useLatestSave';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';
import { chooseWebLanguage, useSelectedWebLanguage } from '@/lib/webLanguage';
import { setThemePreference, useThemePreference } from '@/lib/webTheme';

const languages = [
  { code: 'es', label: 'Español' },
  { code: 'en', label: 'English' },
  { code: 'pt', label: 'Português' },
];

type RidePayment = Extract<PaymentMethod, 'cash' | 'tricicoin' | 'mixed'>;
const PAYMENTS: { value: RidePayment; labelKey: string }[] = [
  { value: 'cash', labelKey: 'profile.payment_cash' },
  { value: 'tricicoin', labelKey: 'profile.payment_tricicoin' },
  { value: 'mixed', labelKey: 'profile.payment_mixed' },
];

const THEMES: { value: 'light' | 'dark' | 'system'; labelKey: string; icon: IconName }[] = [
  { value: 'light', labelKey: 'web.theme_light', icon: 'sun' },
  { value: 'dark', labelKey: 'web.theme_dark', icon: 'moon' },
  { value: 'system', labelKey: 'web.theme_system', icon: 'monitor' },
];

// One switch per notification category, the same four (and labels) as the
// app's settings (apps/client/app/profile/settings.tsx). Each is a column of
// notification_preferences that send-push reads before sending (TG-18).
const NOTIF_CATEGORIES = [
  { key: 'ride_updates', labelKey: 'profile.notif_rides' },
  { key: 'chat_messages', labelKey: 'profile.notif_chat' },
  { key: 'payment_updates', labelKey: 'profile.notif_wallet' },
  { key: 'promotions', labelKey: 'profile.notif_promos' },
] as const;
type NotifCategory = (typeof NOTIF_CATEGORIES)[number]['key'];

interface Notices extends Record<NotifCategory, boolean> {
  sms: boolean;
  /** undefined: the row has no such column, so there is nothing to ask. null: never asked. */
  marketing: boolean | null | undefined;
}

async function readNotices(userId: string): Promise<Notices> {
  const [prefs, sms, profile] = await Promise.all([
    notificationService.getPreferences(userId),
    notificationService.getSmsPreference(userId),
    authService.getUserById(userId),
  ]);
  return {
    // Without a row the server sends every category.
    ride_updates: prefs?.ride_updates ?? true,
    chat_messages: prefs?.chat_messages ?? true,
    payment_updates: prefs?.payment_updates ?? true,
    promotions: prefs?.promotions ?? true,
    sms,
    marketing: profile?.marketing_opt_in,
  };
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const { userId } = useSessionUserId();
  return (
    <AccountPage title={t('web.settings')}>
      <LanguageGroup userId={userId} />
      <PaymentGroup userId={userId} />
      <Group title={t('web.appearance')}>
        <ThemeChoices label={t('web.appearance')} />
      </Group>
      <NoticesGroup userId={userId} />
      <WebPushGroup userId={userId} />
      <Group title={t('profile.section_account')}>
        <ButtonLink look="danger" wide href="/account/delete">{t('profile.delete_account')}</ButtonLink>
      </Group>
    </AccountPage>
  );
}

function LanguageGroup({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  // The row marked: the language on its way while it downloads, the one in
  // use otherwise. Never a copy of localStorage: the saved language may not
  // be the one in use (its download failed on load; it is tried again on the
  // next visit).
  const language = useSelectedWebLanguage();
  // The name of the last language picked, when its download failed.
  const [failed, setFailed] = useState<string | null>(null);

  async function choose({ code, label }: { code: string; label: string }) {
    // The first switch to English or Portuguese downloads its texts (TG-62),
    // and the person can pick another language meanwhile. null = a later
    // choice superseded this one, or its download failed: lib/webLanguage.ts
    // already put the row back on the language in use, kept the language
    // saved before, and there is nothing to persist. A failed download is said
    // under the list; a superseded choice is not.
    setFailed(null);
    const chosen = await chooseWebLanguage(code, () => setFailed(label));
    if (chosen === null || !userId) return;
    // Best effort: public.users keeps the language for the other devices.
    await getSupabaseClient().from('users').update({ preferred_language: chosen }).eq('id', userId).then(() => {}, () => {});
  }

  return (
    <Group title={t('web.language')} note={t('web.language_hint')}>
      <List>
        {languages.map((option) => (
          <ChoiceRow
            key={option.code}
            title={option.label}
            lang={option.code}
            chosen={option.code === language}
            onChoose={() => { void choose(option); }}
          />
        ))}
      </List>
      {failed && <FormMessage tone="error">{t('web.language_download_failed', { language: failed })}</FormMessage>}
    </Group>
  );
}

/** The payment a ride starts with: customer_profiles.default_payment_method, as in the app. */
function PaymentGroup({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const profile = useRead(userId, (id) => customerService.ensureProfile(id));
  const show = (method: PaymentMethod) => profile.change((now) => ({ ...now, default_payment_method: method }));
  const save = useLatestSave<PaymentMethod>(
    (method) => customerService.updateProfile(profile.data!.id, { default_payment_method: method }),
    show,
  );
  const title = t('profile.payment_method');

  return (
    <Group title={title} note={<>{t('web.payment_method_hint')} {t('web.payment_mixed_hint')}</>}>
      {profile.failed ? (
        <WebErrorState compact title={t('web:account.payment_load_error')} onRetry={profile.reload} retrying={profile.busy} />
      ) : (
        <Choices
          hidden
          label={title}
          options={PAYMENTS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
          // No option looks chosen until the server says which one is.
          value={(profile.data?.default_payment_method as RidePayment | undefined) ?? null}
          disabled={!profile.data}
          onChange={(method) => {
            const now = profile.data!.default_payment_method;
            if (method === now) return;
            show(method);
            void save.push(method, now);
          }}
        />
      )}
      {save.state === 'failed' && <FormMessage tone="error">{t('web:account.save_error')}</FormMessage>}
    </Group>
  );
}

function ThemeChoices({ label }: { label: string }) {
  const { t } = useTranslation();
  // The same state as the button of the header (lib/webTheme.ts).
  const theme = useThemePreference();
  return (
    <Choices
      hidden
      label={label}
      options={THEMES.map(({ value, labelKey, icon }) => ({ value, label: t(labelKey), icon }))}
      value={theme}
      onChange={setThemePreference}
    />
  );
}

/** What the account gets, on its phones and in the browsers of WebPushGroup, the SMS and the marketing emails (TG-136, TG-93). */
function NoticesGroup({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const notices = useRead(userId, readNotices);
  // A switch takes no second press until its save answers, so a failure puts
  // back what was on the screen when that save started (TG-18). The ref closes
  // the gap before the switch is drawn as busy.
  const savingRef = useRef<Set<keyof Notices>>(new Set());
  const [saving, setSaving] = useState<ReadonlySet<keyof Notices>>(new Set());
  const [failed, setFailed] = useState(false);

  async function save(key: keyof Notices, on: boolean, write: (id: string) => Promise<unknown>) {
    if (!userId || savingRef.current.has(key)) return;
    savingRef.current.add(key);
    setSaving(new Set(savingRef.current));
    setFailed(false);
    notices.change((now) => ({ ...now, [key]: on }));
    try {
      await write(userId);
    } catch (err) {
      console.error('Error saving a notification switch:', err);
      notices.change((now) => ({ ...now, [key]: !on }));
      setFailed(true);
    } finally {
      savingRef.current.delete(key);
      setSaving(new Set(savingRef.current));
    }
  }

  let content;
  if (notices.failed) {
    content = <WebErrorState compact title={t('web:account.notices_load_error')} onRetry={notices.reload} retrying={notices.busy} />;
  } else if (!notices.data) {
    content = <WebSkeletonRows count={NOTIF_CATEGORIES.length + 1} />;
  } else {
    const now = notices.data;
    content = (
      <List>
        {NOTIF_CATEGORIES.map(({ key, labelKey }) => (
          <SwitchRow
            key={key}
            title={t(labelKey)}
            on={now[key]}
            busy={saving.has(key)}
            // Only the category that was touched: a change made in the app to
            // another one is never overwritten from here.
            onChange={(on) => { void save(key, on, (id) => notificationService.updatePreferences(id, { [key]: on })); }}
          />
        ))}
        <SwitchRow
          title={t('web.sms')}
          detail={t('web.sms_updates')}
          on={now.sms}
          busy={saving.has('sms')}
          onChange={(on) => { void save('sms', on, (id) => notificationService.updateSmsPreference(id, on)); }}
        />
        {now.marketing !== undefined && (
          <SwitchRow
            title={t('profile.marketing_settings_title')}
            detail={t('profile.marketing_settings_subtitle')}
            on={now.marketing === true}
            busy={saving.has('marketing')}
            onChange={(on) => {
              void save('marketing', on, async (id) => {
                // null: the consent columns do not exist yet, so nothing was saved.
                if (!(await authService.setMarketingOptIn(id, on, 'settings'))) throw new Error('consent not saved');
              });
            }}
          />
        )}
      </List>
    );
  }
  return (
    <Group title={t('web.notifications')} note={t('web.notifications_app_hint')}>
      {content}
      {failed && <FormMessage tone="error">{t('web:account.save_error')}</FormMessage>}
    </Group>
  );
}
