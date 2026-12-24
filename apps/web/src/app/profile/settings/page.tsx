'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { getSupabaseClient, notificationService, customerService, authService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { chooseWebLanguage, useSelectedWebLanguage } from '@/lib/webLanguage';
import { setThemePreference, useThemePreference } from '@/lib/webTheme';
import type { CustomerProfile, PaymentMethod } from '@tricigo/types';

const languages = [
  { code: 'es', label: 'Español' },
  { code: 'en', label: 'English' },
  { code: 'pt', label: 'Português' },
];

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'tricicoin', 'mixed'];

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
const ALL_ON: Record<NotifCategory, boolean> = {
  ride_updates: true,
  chat_messages: true,
  payment_updates: true,
  promotions: true,
};

export default function SettingsPage() {
  const { t } = useTranslation();
  const [userId, setUserId] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  // The row marked: the language on its way while it downloads, the one in
  // use otherwise. Never a copy of localStorage: the saved language may not
  // be the one in use (its download failed on load; it is tried again on the
  // next visit).
  const language = useSelectedWebLanguage();
  // The name of the last language picked, when its download failed.
  const [failedLanguage, setFailedLanguage] = useState<string | null>(null);
  const [categoryPrefs, setCategoryPrefs] = useState<Record<NotifCategory, boolean>>(ALL_ON);
  const [smsNotifications, setSmsNotifications] = useState(false);
  const [prefsLoading, setPrefsLoading] = useState(false);
  // Switches with a save in flight, by key ('sms' or a category). A switch is
  // disabled until its save answers, so a failure restores the value that was
  // on screen when the save started and not a stale one (TG-18). `savingRef`
  // closes the gap before the disabled state is painted.
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const savingRef = useRef<Set<string>>(new Set());
  // The same state as the button of the header (lib/webTheme.ts).
  const darkMode = useThemePreference();
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  // Marketing consent (mig 00618). `undefined` = the profile row has no such
  // column (or isn't loaded yet) → the row stays hidden; `null` = never asked.
  const [marketingOptIn, setMarketingOptIn] = useState<boolean | null | undefined>(undefined);
  const [marketingSaving, setMarketingSaving] = useState(false);

  useEffect(() => {
    getSupabaseClient().auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null);
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });
  }, []);

  // Load notification preferences from DB
  useEffect(() => {
    if (!userId) return;
    setPrefsLoading(true);
    Promise.all([
      notificationService.getPreferences(userId),
      notificationService.getSmsPreference(userId),
    ]).then(([prefs, sms]) => {
      if (prefs) {
        setCategoryPrefs({
          ride_updates: prefs.ride_updates,
          chat_messages: prefs.chat_messages,
          payment_updates: prefs.payment_updates,
          promotions: prefs.promotions,
        });
      }
      setSmsNotifications(sms);
    }).catch(() => {}).finally(() => setPrefsLoading(false));
  }, [userId]);

  // Load the customer profile — the default payment method lives there
  // (not on the auth user), parity con el settings móvil.
  useEffect(() => {
    if (!userId) return;
    customerService.ensureProfile(userId).then((cp) => {
      setCustomerProfile(cp);
      setPaymentMethod(cp.default_payment_method);
    }).catch(() => {});
  }, [userId]);

  // Load the public.users row — `user` above is the auth session user, which
  // doesn't carry the marketing consent columns.
  useEffect(() => {
    if (!userId) return;
    authService.getUserById(userId).then((profile) => {
      setMarketingOptIn(profile?.marketing_opt_in);
    }).catch(() => {});
  }, [userId]);

  async function handleSelectPayment(method: PaymentMethod) {
    if (!customerProfile || method === paymentMethod) return;
    const prev = paymentMethod;
    setPaymentMethod(method); // optimistic
    try {
      await customerService.updateProfile(customerProfile.id, { default_payment_method: method });
    } catch {
      setPaymentMethod(prev); // revert on failure
    }
  }

  function beginSave(key: string): boolean {
    if (savingRef.current.has(key)) return false;
    savingRef.current.add(key);
    setSaving(new Set(savingRef.current));
    return true;
  }

  function endSave(key: string) {
    savingRef.current.delete(key);
    setSaving(new Set(savingRef.current));
  }

  // Writes only the category that was touched, so a change made in the app to
  // another category is never overwritten from here.
  function handleToggleCategory(category: NotifCategory) {
    if (!userId || !beginSave(category)) return;
    const newVal = !categoryPrefs[category];
    setCategoryPrefs((prev) => ({ ...prev, [category]: newVal }));
    notificationService
      .updatePreferences(userId, { [category]: newVal })
      .catch(() => setCategoryPrefs((prev) => ({ ...prev, [category]: !newVal })))
      .finally(() => endSave(category));
  }

  function handleToggleSms() {
    if (!userId || !beginSave('sms')) return;
    const newVal = !smsNotifications;
    setSmsNotifications(newVal);
    notificationService
      .updateSmsPreference(userId, newVal)
      .catch(() => setSmsNotifications(!newVal))
      .finally(() => endSave('sms'));
  }

  async function handleToggleMarketing() {
    if (!userId || marketingSaving) return;
    const prev = marketingOptIn;
    const newVal = !prev;
    setMarketingOptIn(newVal); // optimistic
    setMarketingSaving(true);
    try {
      const updated = await authService.setMarketingOptIn(userId, newVal, 'settings');
      // null = the consent columns don't exist yet → nothing was saved.
      if (!updated) setMarketingOptIn(prev);
    } catch {
      setMarketingOptIn(prev); // revert on failure
    } finally {
      setMarketingSaving(false);
    }
  }

  function handleLanguageChange({ code, label }: { code: string; label: string }) {
    // The first switch to English or Portuguese downloads its texts (TG-62),
    // and the person can pick another language meanwhile. null = a later
    // choice superseded this one, or its download failed: lib/webLanguage.ts
    // already put the row back on the language in use, kept the language
    // saved before, and there is nothing to persist. A failed download is said
    // under the list; a superseded choice is not.
    setFailedLanguage(null);
    void chooseWebLanguage(code, () => setFailedLanguage(label)).then((lng) => {
      if (lng === null) return;
      // Persist to public.users so the language syncs across devices (parity con
      // el users.preferred_language del settings móvil). Best-effort.
      if (userId) {
        void getSupabaseClient().from('users').update({ preferred_language: lng }).eq('id', userId).then(() => {}, () => {});
      }
    });
  }

  if (authLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <p style={{ color: 'var(--text-tertiary)' }}>{t('loading', { defaultValue: 'Cargando...' })}</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '1rem' }}>
        <p style={{ color: 'var(--text-secondary)' }}>{t('web.login_required', { defaultValue: 'Inicia sesión para ver la configuración' })}</p>
        <Link href="/login" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          {t('web.login', { defaultValue: 'Iniciar sesión' })}
        </Link>
      </div>
    );
  }

  const toggleStyle = (enabled: boolean): React.CSSProperties => ({
    width: 48,
    height: 28,
    borderRadius: 14,
    background: enabled ? 'var(--primary)' : 'var(--switch-off)',
    position: 'relative',
    cursor: 'pointer',
    transition: 'background 0.2s',
    border: 'none',
    padding: 0,
    flexShrink: 0,
  });

  const toggleKnobStyle = (enabled: boolean): React.CSSProperties => ({
    width: 22,
    height: 22,
    borderRadius: '50%',
    background: '#fff',
    position: 'absolute',
    top: 3,
    left: enabled ? 23 : 3,
    transition: 'left 0.2s',
    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
  });

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '2rem 1rem', background: 'var(--bg-card)', minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '2rem' }}>
        <Link href="/profile" aria-label={t('back', { defaultValue: 'Volver' })} style={{ color: 'var(--text-primary)', textDecoration: 'none', marginRight: '1rem' }}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </Link>
        <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>{t('web.settings', { defaultValue: 'Configuración' })}</h1>
      </div>

      {/* Language Section */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.language', { defaultValue: 'Idioma' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', overflow: 'hidden' }}>
          {languages.map((lang, index) => (
            <button
              key={lang.code}
              onClick={() => handleLanguageChange(lang)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                width: '100%',
                padding: '1rem 1.25rem',
                background: 'transparent',
                border: 'none',
                borderBottom: index < languages.length - 1 ? '1px solid var(--border-light)' : 'none',
                cursor: 'pointer',
                fontSize: '0.95rem',
                color: 'var(--text-primary)',
                textAlign: 'left',
              }}
            >
              <span style={{ fontWeight: language === lang.code ? 600 : 400 }}>{lang.label}</span>
              {language === lang.code && (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--primary)" stroke="none">
                  <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" />
                </svg>
              )}
            </button>
          ))}
        </div>
        {failedLanguage && (
          <p role="alert" style={{ fontSize: '0.85rem', color: 'var(--text-primary)', margin: '0.75rem 0 0' }}>
            {t('web.language_download_failed', { language: failedLanguage })}
          </p>
        )}
        <p style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)', margin: '0.5rem 0 0' }}>
          {t('web.language_hint')}
        </p>
      </div>

      {/* Default payment method (parity con el selector del settings móvil —
          vive en customer_profiles.default_payment_method, no en el auth user). */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('profile.payment_method', { defaultValue: 'Método de pago predeterminado' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', overflow: 'hidden', display: 'flex' }}>
          {PAYMENT_METHODS.map((method) => {
            const on = paymentMethod === method;
            const label = method === 'cash'
              ? t('profile.payment_cash', { defaultValue: 'Efectivo' })
              : method === 'tricicoin'
                ? t('profile.payment_tricicoin', { defaultValue: 'TriciCoin' })
                : t('profile.payment_mixed', { defaultValue: 'Mixto' });
            return (
              <button
                key={method}
                onClick={() => handleSelectPayment(method)}
                disabled={!customerProfile}
                style={{
                  flex: 1, padding: '0.875rem 0.5rem',
                  background: on ? 'var(--primary)' : 'transparent',
                  color: on ? 'var(--on-primary)' : 'var(--text-primary)',
                  border: 'none', cursor: customerProfile ? 'pointer' : 'not-allowed',
                  fontWeight: on ? 600 : 400, fontSize: '0.875rem', transition: 'all 0.2s',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p style={{ fontSize: '0.78rem', color: 'var(--text-tertiary)', margin: '0.5rem 0 0' }}>
          {t('web.payment_method_hint', { defaultValue: 'Se usará por defecto al pedir un viaje.' })}{' '}
          {t('web.payment_mixed_hint')}
        </p>
      </div>

      {/* Appearance */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.appearance', { defaultValue: 'Apariencia' })}
        </h2>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', overflow: 'hidden', display: 'flex' }}>
          {(['light', 'dark', 'system'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setThemePreference(mode)}
              aria-pressed={darkMode === mode}
              style={{
                flex: 1,
                padding: '0.875rem 0.5rem',
                background: darkMode === mode ? 'var(--primary)' : 'transparent',
                color: darkMode === mode ? 'var(--on-primary)' : 'var(--text-primary)',
                border: 'none',
                cursor: 'pointer',
                fontWeight: darkMode === mode ? 600 : 400,
                fontSize: '0.875rem',
                transition: 'all 0.2s',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
                {mode === 'light' ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
                ) : mode === 'dark' ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
                )}
                {mode === 'light' ? t('web.theme_light', { defaultValue: 'Claro' }) :
                 mode === 'dark' ? t('web.theme_dark', { defaultValue: 'Oscuro' }) :
                 t('web.theme_system', { defaultValue: 'Sistema' })}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Notification Preferences */}
      <div>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('web.notifications', { defaultValue: 'Notificaciones' })}
        </h2>
        {/* The site sends no push: these are the app's notifications (TG-136). */}
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: '0 0 0.75rem' }}>
          {t('web.notifications_app_hint')}
        </p>
        <div style={{ background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid var(--border-light)', overflow: 'hidden' }}>
          {NOTIF_CATEGORIES.map(({ key, labelKey }) => {
            const label = t(labelKey);
            return (
              <div
                key={key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '1rem 1.25rem',
                  borderBottom: '1px solid var(--border-light)',
                }}
              >
                <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)' }}>{label}</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={categoryPrefs[key]}
                  aria-label={label}
                  onClick={() => handleToggleCategory(key)}
                  disabled={prefsLoading || saving.has(key)}
                  style={toggleStyle(categoryPrefs[key])}
                >
                  <div style={toggleKnobStyle(categoryPrefs[key])} />
                </button>
              </div>
            );
          })}

          {/* SMS */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem 1.25rem',
            borderBottom: marketingOptIn !== undefined ? '1px solid var(--border-light)' : 'none',
          }}>
            <div>
              <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)' }}>{t('web.sms', { defaultValue: 'SMS' })}</p>
              <p style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>{t('web.sms_updates', { defaultValue: 'Avisos de tus viajes por mensaje de texto' })}</p>
            </div>
            <button type="button" role="switch" aria-checked={smsNotifications} aria-label={t('web.sms')} onClick={handleToggleSms} disabled={prefsLoading || saving.has('sms')} style={toggleStyle(smsNotifications)}>
              <div style={toggleKnobStyle(smsNotifications)} />
            </button>
          </div>

          {/* Marketing consent: only the marketing e-mails read it (TG-93) */}
          {marketingOptIn !== undefined && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '1rem 1.25rem',
            }}>
              <div>
                <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-primary)' }}>{t('profile.marketing_settings_title', { defaultValue: 'Novedades por correo' })}</p>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', color: 'var(--text-tertiary)' }}>{t('profile.marketing_settings_subtitle', { defaultValue: 'Las campañas de TriciGo con promociones y novedades' })}</p>
              </div>
              <button type="button" role="switch" aria-checked={marketingOptIn === true} aria-label={t('profile.marketing_settings_title')} onClick={handleToggleMarketing} disabled={marketingSaving} style={toggleStyle(marketingOptIn === true)}>
                <div style={toggleKnobStyle(marketingOptIn === true)} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Danger zone — eliminar cuenta (parity con el settings móvil). La
          página /account/delete ya existía pero no estaba enlazada desde aquí. */}
      <div style={{ marginTop: '2rem' }}>
        <h2 style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--error, #dc2626)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.75rem' }}>
          {t('profile.section_account', { defaultValue: 'Cuenta' })}
        </h2>
        <Link
          href="/account/delete"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1rem 1.25rem', background: 'var(--bg-card)', borderRadius: '1rem', border: '1px solid rgba(239,68,68,0.3)', textDecoration: 'none', color: 'var(--error, #dc2626)', fontSize: '0.95rem', fontWeight: 600 }}
        >
          {t('profile.delete_account', { defaultValue: 'Eliminar cuenta' })}
          <span aria-hidden="true">›</span>
        </Link>
      </div>
    </main>
  );
}
