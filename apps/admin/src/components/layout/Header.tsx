'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Menu, Moon, Sun, User as UserIcon } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { canOpenPanelPath, menuRole } from '@tricigo/utils/adminPanelAccess';
import { useAdminUser } from '@/lib/useAdminUser';
import { usePanelRole } from '@/lib/panelRole';
import { createBrowserClient } from '@/lib/supabase-server';
import { useSidebar } from './SidebarContext';
import { useTheme } from './ThemeProvider';
import { NotificationBell } from './NotificationBell';
import { panelPageName } from './panelNav';
import { SupportShiftSwitch } from '@/components/support/SupportShiftSwitch';

// No search box and no province selector here (TG-148): the box searched nothing and the
// selector filtered nothing. Bring them back with a search and a filter that work.

export function Header() {
  const { email, loading } = useAdminUser();
  const pathname = usePathname();
  const router = useRouter();
  const { toggle } = useSidebar();
  const { theme, toggle: toggleTheme } = useTheme();
  const { t } = useTranslation('admin');
  const { role } = usePanelRole();
  const panelRole = menuRole(role);
  const isMarketing = panelRole === 'marketing';
  // The support shift (00683) is for ops staff; a role that could not be read gets nothing.
  const isOpsStaff = role === 'operator' || role === 'admin' || role === 'super_admin';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const handleLogout = async () => {
    const supabase = createBrowserClient();
    // `scope: 'local'` is required: supabase-js defaults to 'global', which
    // would also end this admin's sessions elsewhere (e.g. their phone).
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/login');
    router.refresh();
  };

  // Named as in the menu (panelNav.ts): the menu group, the pages above this one, then this one.
  const page = panelPageName(pathname);
  const trail = [
    ...(page.groupTitleKey ? [{ key: page.groupTitleKey, label: t(page.groupTitleKey) }] : []),
    ...page.parents.map((p) => ({ key: p.href, label: t(p.labelKey) })),
  ];
  const title = t(page.title.labelKey);
  const initial = email.charAt(0).toUpperCase() || 'A';

  // The header wraps instead of cutting the title: when the title and the actions do not fit on
  // one line (phones, tablets), the actions go to a second line and the title keeps its width.
  return (
    <header
      aria-label={t('header.panel_label')}
      className="sticky top-0 z-30 flex min-h-16 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-surface-elevated/80 px-3 py-2 backdrop-blur-xl supports-[backdrop-filter]:bg-surface-elevated/65 md:px-6"
    >
      {/* Mobile hamburger */}
      <button
        onClick={toggle}
        aria-label={t('sidebar.open_menu', { defaultValue: 'Abrir menú' })}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-sunken hover:text-ink md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Where you are: the menu group and the pages above, then the page's name */}
      <div className="min-w-0 flex-[1_1_10rem]">
        {trail.length > 0 && (
          <p className="hidden flex-wrap items-center gap-x-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-ink-subtle md:flex">
            {trail.map((c, i) => (
              <span key={c.key} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true" className="text-ink-subtle/60">/</span>}
                {c.label}
              </span>
            ))}
          </p>
        )}
        <h1 className="break-words font-display text-[15px] font-semibold leading-tight text-ink md:text-[17px] md:tracking-[-0.02em]">
          {title}
        </h1>
      </div>

      {/* Actions */}
      <div className="ml-auto flex shrink-0 items-center gap-1.5 md:gap-2">
        <button
          onClick={toggleTheme}
          aria-label={theme === 'dark'
            ? t('header.light_mode', { defaultValue: 'Pasar a claro' })
            : t('header.dark_mode', { defaultValue: 'Pasar a oscuro' })}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {isOpsStaff && <SupportShiftSwitch />}

        {!isMarketing && <NotificationBell />}

        {/* User menu */}
        <div ref={menuRef} className="relative">
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1 pr-3 hover:bg-surface-sunken"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-primary-500 to-primary-700 font-display text-xs font-semibold text-white">
              {loading ? '…' : initial}
            </span>
            <span className="hidden max-w-[140px] truncate text-xs font-medium text-ink md:inline">
              {loading ? '…' : email}
            </span>
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-50 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-surface-elevated shadow-elev-3 animate-fade-in"
            >
              <div className="flex items-center gap-2.5 border-b border-line px-3 py-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-primary-500 to-primary-700 font-display text-xs font-semibold text-white">
                  {initial}
                </span>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium text-ink">{email || '—'}</span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                    {panelRole === 'marketing'
                      ? t('header.role_marketing', { defaultValue: 'Marketing' })
                      : panelRole === 'operator'
                        ? t('header.role_operator', { defaultValue: 'Operador' })
                        : t('header.role_admin', { defaultValue: 'Administrador' })}
                  </span>
                </div>
              </div>
              {canOpenPanelPath(panelRole, '/settings') && (
                <button
                  onClick={() => router.push('/settings')}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-ink-muted hover:bg-surface-sunken hover:text-ink"
                  role="menuitem"
                >
                  <UserIcon className="h-4 w-4" /> {t('header.profile', { defaultValue: 'Mi perfil' })}
                </button>
              )}
              <button
                onClick={handleLogout}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-error hover:bg-error-light/60 dark:hover:bg-error/10"
                role="menuitem"
              >
                <LogOut className="h-4 w-4" /> {t('sidebar.logout', { defaultValue: 'Cerrar sesión' })}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
