'use client';

import { useState, useEffect, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import { useTranslation } from '@tricigo/i18n';
import { getSupabaseClient, notificationService, useFeatureFlag } from '@tricigo/api';
import { realEmail } from '@tricigo/utils';
import type { User } from '@supabase/supabase-js';

interface NavLink {
  href: string;
  label: string;
  /** False for a link that shares its page with another one, so only that one lights up. */
  highlight?: boolean;
}

/**
 * A row of the phone menu: at least 48 px tall, so it is easy to hit with a
 * thumb (TG-135, F08: the links without a session were 18 px tall).
 */
function menuRowStyle(active: boolean): CSSProperties {
  return {
    color: active ? 'var(--primary)' : 'var(--text-primary)',
    textDecoration: 'none',
    fontWeight: active ? 600 : 500,
    fontSize: 'var(--text-md)',
    minHeight: 48,
    padding: '0 0.5rem',
    borderRadius: 'var(--radius-sm)',
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    transition: 'background var(--transition-fast)',
    background: active ? 'var(--primary-alpha-10)' : 'transparent',
  };
}

/** «Pedir viaje» at the top of the phone menu: the main action, as a full-width button. */
const MENU_BOOK_STYLE: CSSProperties = {
  minHeight: 48,
  width: '100%',
  padding: '0 1rem',
  marginBottom: '0.5rem',
  textDecoration: 'none',
};

const MENU_GROUP_TITLE_STYLE: CSSProperties = {
  fontSize: 'var(--text-xs)',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: 'var(--text-tertiary)',
  padding: '0.5rem 0.5rem 0.25rem',
};

export function WebHeader() {
  const { t } = useTranslation('web');
  const currentPath = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pathname, setPathname] = useState('/');
  const [isDark, setIsDark] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const rechargeOn = useFeatureFlag('diaspora_recharge_enabled');

  useEffect(() => {
    setPathname(window.location.pathname);
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem('tricigo-theme');
    if (saved === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      setIsDark(true);
    } else if (saved === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
      setIsDark(false);
    } else {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      if (prefersDark) {
        setIsDark(true);
      }
    }
  }, []);

  const toggleDark = () => {
    const newDark = !isDark;
    setIsDark(newDark);
    if (newDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
      localStorage.setItem('tricigo-theme', 'dark');
    } else {
      document.documentElement.setAttribute('data-theme', 'light');
      localStorage.setItem('tricigo-theme', 'light');
    }
  };

  useEffect(() => {
    const supabase = getSupabaseClient();
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      setIsLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
        setIsLoading(false);
      },
    );
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    notificationService.getUnreadCount(user.id).then(setUnreadCount).catch(() => {});
    const sub = notificationService.subscribeToNotifications(user.id, () => {
      notificationService.getUnreadCount(user.id).then(setUnreadCount).catch(() => {});
    });
    return () => { sub?.unsubscribe?.(); };
  }, [user]);

  const isAuthenticated = !!user;

  const signOut = async () => {
    const supabase = getSupabaseClient();
    // `scope: 'local'` is required: supabase-js defaults to 'global',
    // which would also end the user's session on their phone. Ordinary
    // logout must only affect this browser. See authService.signOut().
    await supabase.auth.signOut({ scope: 'local' });
    setUser(null);
    window.location.href = '/';
  };

  const initial = user?.user_metadata?.full_name?.[0]
    ?? realEmail(user?.email)?.[0]?.toUpperCase()
    ?? '?';
  const avatarUrl = user?.user_metadata?.avatar_url;

  const DarkToggle = () => (
    <button
      onClick={toggleDark}
      className="theme-toggle"
      aria-label={t('toggle_theme', { defaultValue: 'Cambiar tema' })}
      style={{
        background: 'var(--bg-hover)',
        border: 'none',
        cursor: 'pointer',
        width: 44,
        height: 44,
        borderRadius: 'var(--radius-sm)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transition: 'background var(--transition-fast)',
      }}
    >
      {isDark ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="5" />
          <line x1="12" y1="1" x2="12" y2="3" />
          <line x1="12" y1="21" x2="12" y2="23" />
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
          <line x1="1" y1="12" x2="3" y2="12" />
          <line x1="21" y1="12" x2="23" y2="12" />
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      )}
    </button>
  );

  function NotificationBadge({ size = 'sm' }: { size?: 'sm' | 'md' }) {
    if (unreadCount <= 0) return null;
    const isSm = size === 'sm';
    return (
      <span
        className="badge-pulse"
        style={{
          // In the text flow, raised a little: placed with `absolute` it
          // covered the end of «Notificaciones» (TG-135, V38).
          position: isSm ? 'relative' : 'static',
          top: isSm ? -6 : undefined,
          marginLeft: isSm ? 2 : undefined,
          minWidth: isSm ? 16 : 18,
          height: isSm ? 16 : 18,
          borderRadius: 'var(--radius-full)',
          background: 'var(--primary)',
          color: '#fff',
          fontSize: '0.6rem',
          fontWeight: 700,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 4px',
        }}
      >
        {unreadCount > 9 ? '9+' : unreadCount}
      </span>
    );
  }

  function LoginLink() {
    if (isLoading || isAuthenticated || currentPath === '/login') return null;
    return (
      <a href="/login" className="btn-base btn-secondary-outline nav-login">
        {t('nav.login')}
      </a>
    );
  }

  const isActive = (l: NavLink) => l.highlight !== false && pathname.startsWith(l.href);

  /** «Pedir viaje», first in every menu (TG-135, F08 and F09). /book sends a visitor without a session to the login. */
  const bookLink: NavLink = { href: '/book', label: t('nav.book_ride') };

  function MenuBookButton() {
    return (
      <a href={bookLink.href} className="btn-base btn-primary-solid" style={MENU_BOOK_STYLE}>
        {bookLink.label}
      </a>
    );
  }

  function AuthNav({ mobile }: { mobile?: boolean }) {
    if (isLoading) return null;

    if (isAuthenticated) {
      const links: NavLink[] = [
        bookLink,
        // With a session, «Recargar» tops up the person's own wallet. /recargar
        // is the form for topping up a relative (TG-135, F10). «Créditos»
        // opens the same page and is the one that lights up there.
        ...(rechargeOn ? [{ href: '/wallet', label: t('recharge.nav'), highlight: false }] : []),
        { href: '/rides', label: t('nav.rides') },
        { href: '/wallet', label: t('nav.wallet') },
        { href: '/notifications', label: t('nav.notifications') },
        { href: '/profile', label: t('nav.profile') },
      ];

      if (mobile) {
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <MenuBookButton />
            {links.slice(1).map((l) => (
              <a key={`${l.href}-${l.label}`} href={l.href} style={menuRowStyle(isActive(l))}>
                {l.label}
                {l.href === '/notifications' && <NotificationBadge size="md" />}
              </a>
            ))}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.75rem',
              paddingTop: '0.75rem',
              marginTop: '0.5rem',
              borderTop: '1px solid var(--border-light)',
            }}>
              <a
                href="/profile"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  flex: 1,
                  minWidth: 0,
                  minHeight: 48,
                  textDecoration: 'none',
                  color: 'var(--text-primary)',
                }}
              >
                <span style={{
                  width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                  background: 'var(--gradient-primary)', color: 'white',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '0.85rem', fontWeight: 700, overflow: 'hidden',
                }}>
                  {avatarUrl ? <img src={avatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initial}
                </span>
                <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user?.user_metadata?.full_name || realEmail(user?.email) || user?.phone}
                </span>
              </a>
              <button
                onClick={signOut}
                aria-label={t('nav.logout')}
                style={{
                  background: 'none',
                  border: '1px solid var(--border)',
                  padding: '0.4rem 0.75rem',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: 'var(--text-xs)',
                  fontFamily: 'inherit',
                  fontWeight: 500,
                }}
              >
                {t('nav.logout')}
              </button>
            </div>
          </div>
        );
      }

      // No «Salir» here: next to the avatar it signed out in one tap. It is in
      // the profile («Cerrar sesión»), which the avatar opens (TG-135, F12).
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.5rem' }}>
          {links.map((l) => (
            <a
              key={`${l.href}-${l.label}`}
              href={l.href}
              className="nav-link-animated"
              style={{
                color: isActive(l) ? 'var(--primary)' : undefined,
                position: 'relative',
                fontWeight: isActive(l) ? 600 : undefined,
                fontSize: 'var(--text-base)',
                whiteSpace: 'nowrap',
              }}
              aria-label={l.label}
            >
              {l.label}
              {l.href === '/notifications' && <NotificationBadge />}
            </a>
          ))}
          <a
            href="/profile"
            aria-label={t('nav.profile')}
            title={t('nav.profile')}
            style={{
              width: 34, height: 34, borderRadius: '50%', flexShrink: 0,
              background: 'var(--gradient-primary)', color: 'white',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '0.8rem', fontWeight: 700, overflow: 'hidden',
              boxShadow: 'var(--shadow-sm)',
              textDecoration: 'none',
            }}
          >
            {avatarUrl ? <img src={avatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initial}
          </a>
        </div>
      );
    }

    if (mobile) {
      // TG-135, F08: «Pedir viaje», the services and Empresas, and rows a thumb can hit.
      const services: NavLink[] = [
        { href: '/triciclo', label: t('home.service_triciclo') },
        { href: '/moto', label: t('home.service_moto') },
        { href: '/auto', label: t('home.service_auto') },
        { href: '/mensajeria', label: t('home.service_mensajeria') },
      ];
      const more: NavLink[] = [
        { href: '/conductores', label: t('nav.drivers') },
        { href: '/empresas', label: t('nav.business') },
        ...(rechargeOn ? [{ href: '/recargar', label: t('recharge.nav') }] : []),
        { href: '/blog', label: t('nav.blog') },
      ];
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          <MenuBookButton />
          <div style={MENU_GROUP_TITLE_STYLE}>{t('nav.services')}</div>
          {services.map((l) => (
            <a key={l.href} href={l.href} style={menuRowStyle(isActive(l))}>{l.label}</a>
          ))}
          <div style={{ borderTop: '1px solid var(--border-light)', margin: '0.5rem 0' }} />
          {more.map((l) => (
            <a key={l.href} href={l.href} style={menuRowStyle(isActive(l))}>{l.label}</a>
          ))}
        </div>
      );
    }

    return (
      <>
        {rechargeOn && <a href="/recargar" className="nav-link-animated" style={{ fontSize: 'var(--text-base)' }}>{t('recharge.nav')}</a>}
        <a href="/conductores" className="nav-link-animated" style={{ fontSize: 'var(--text-base)' }}>{t('nav.drivers')}</a>
        <a href="/blog" className="nav-link-animated" style={{ fontSize: 'var(--text-base)' }}>{t('nav.blog')}</a>
      </>
    );
  }

  return (
    <header
      className="header-glass"
      style={{ position: 'sticky', top: 0, zIndex: 50 }}
    >
      <div className="header-bar" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '0.75rem 1.5rem',
        maxWidth: 1200,
        margin: '0 auto',
      }}>
        <a href="/" style={{ textDecoration: 'none', color: 'inherit', display: 'flex', alignItems: 'center' }} aria-label="Ir a inicio de TriciGo">
          {/* next/image serves the 600x143 PNG at the size it shows (28 px tall)
              as WebP: about 3 KB instead of 40 KB on every page (TG-60). */}
          <Image
            src={isDark ? '/logo-wordmark-white.png' : '/logo-wordmark.png'}
            alt="TriciGo"
            width={117}
            height={28}
            style={{ height: 28, width: 'auto' }}
          />
        </a>

        <nav style={{ gap: '1.5rem', alignItems: 'center' }} className="nav-desktop" aria-label="Navegación principal">
          <AuthNav />
          <LoginLink />
          <DarkToggle />
        </nav>

        <div className="nav-mobile-toggle">
          <LoginLink />
          <DarkToggle />
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={menuOpen ? t('nav.close_menu') : t('nav.open_menu')}
            aria-expanded={menuOpen}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '0.5rem',
              fontSize: '1.4rem',
              lineHeight: 1,
              color: 'var(--text-primary)',
            }}
          >
            {menuOpen ? '\u2715' : '\u2630'}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          style={{
            padding: '0.5rem 1.5rem 1rem',
            borderTop: '1px solid var(--border-light)',
          }}
          className="nav-mobile-menu"
        >
          <AuthNav mobile />
        </div>
      )}
    </header>
  );
}
