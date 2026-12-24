'use client';

import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Menu, Moon, Settings, Sun } from 'lucide-react';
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
import { usePopover } from '@/components/ui/usePopover';

// No search box and no province selector here (TG-148): the box searched nothing and the
// selector filtered nothing. Bring them back with a search and a filter that work.

// The controls and the gaps keep their size in px while the text grows: at 200 % text on a phone,
// buttons that grew too pushed the bell and the account off the screen.
const ICON_BUTTON =
  'inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink lg:h-[36px] lg:w-[36px]';

/** The first letter of the account, drawn like the people of the lists (PersonCell). */
function Avatar({ letter }: { letter: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-primary-500/10 font-display text-[14px] font-semibold text-primary-700 dark:text-primary-400"
    >
      {letter}
    </span>
  );
}

function AccountMenu() {
  const { email, loading } = useAdminUser();
  const router = useRouter();
  const { theme, toggle: toggleTheme } = useTheme();
  const { t } = useTranslation('admin');
  const { role } = usePanelRole();
  const panelRole = menuRole(role);
  const { open, close, toggle, rootRef, panelId, buttonProps } = usePopover();
  const letter = loading ? '…' : email.charAt(0).toUpperCase() || 'A';

  const handleLogout = async () => {
    const supabase = createBrowserClient();
    // `scope: 'local'` is required: supabase-js defaults to 'global', which
    // would also end this admin's sessions elsewhere (e.g. their phone).
    await supabase.auth.signOut({ scope: 'local' });
    router.push('/login');
    router.refresh();
  };

  const item = 'flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors';
  return (
    // Not positioned on phones: the panel then hangs from the header, which is as wide as the
    // screen, and it cannot leave it.
    <div ref={rootRef} className="sm:relative">
      <button
        {...buttonProps}
        onClick={toggle}
        aria-label={`${t('header.account')}: ${loading ? '…' : email}`}
        className="flex h-[44px] items-center gap-2 rounded-full border border-line bg-surface p-[5px] hover:bg-surface-sunken lg:h-[40px] lg:p-[3px] xl:pr-3"
      >
        <Avatar letter={letter} />
        <span className="hidden max-w-[160px] truncate text-xs font-medium text-ink xl:inline">{loading ? '…' : email}</span>
      </button>

      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={t('header.account')}
          className="absolute inset-x-3 top-full z-50 mt-2 overflow-hidden rounded-xl border border-line bg-surface-elevated shadow-elev-3 animate-fade-in sm:inset-x-auto sm:right-0 sm:w-64"
        >
          <div className="flex items-center gap-2.5 border-b border-line px-3 py-3">
            <Avatar letter={letter} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{email || '—'}</p>
              <p className="text-xs text-ink-muted">
                {panelRole === 'marketing'
                  ? t('header.role_marketing')
                  : panelRole === 'operator'
                    ? t('header.role_operator')
                    : t('header.role_admin')}
              </p>
            </div>
          </div>
          {/* Phones: the switch and the bell need the room of the header's own button. */}
          <button type="button" onClick={toggleTheme} className={`${item} text-ink hover:bg-surface-sunken sm:hidden`}>
            {theme === 'dark' ? <Sun className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {theme === 'dark' ? t('header.light_mode') : t('header.dark_mode')}
          </button>
          {canOpenPanelPath(panelRole, '/settings') && (
            <button
              type="button"
              onClick={() => {
                close();
                router.push('/settings');
              }}
              className={`${item} text-ink hover:bg-surface-sunken`}
            >
              {/* Named as the page it opens: the panel has no profile page. */}
              <Settings className="h-4 w-4 shrink-0" aria-hidden="true" /> {t(panelPageName('/settings').title.labelKey)}
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className={`${item} text-red-700 hover:bg-red-500/10 dark:text-red-400`}
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" /> {t('sidebar.logout')}
          </button>
        </div>
      )}
    </div>
  );
}

export function Header() {
  const pathname = usePathname();
  const { toggle } = useSidebar();
  const { theme, toggle: toggleTheme } = useTheme();
  const { t } = useTranslation('admin');
  const { role } = usePanelRole();
  const isMarketing = menuRole(role) === 'marketing';
  // The support shift (00683) is for ops staff; a role that could not be read gets nothing.
  const isOpsStaff = role === 'operator' || role === 'admin' || role === 'super_admin';

  // Named as in the menu (panelNav.ts): the menu group, the pages above this one, then this one.
  const page = panelPageName(pathname);
  const trail = [
    ...(page.groupTitleKey ? [{ key: page.groupTitleKey, label: t(page.groupTitleKey) }] : []),
    ...page.parents.map((p) => ({ key: p.href, label: t(p.labelKey) })),
  ];

  // The header wraps instead of cutting: when the title and the actions do not fit on one line
  // (phones, tablets, enlarged text), the actions go below and the title keeps its width.
  return (
    <header
      aria-label={t('header.panel_label')}
      className="sticky top-0 z-30 flex min-h-[64px] shrink-0 flex-wrap items-center gap-x-[8px] gap-y-[4px] border-b border-line bg-surface-elevated/80 px-[12px] py-[8px] backdrop-blur-xl supports-[backdrop-filter]:bg-surface-elevated/65 lg:px-[24px]"
    >
      <button type="button" onClick={toggle} aria-label={t('sidebar.open_menu')} className={`${ICON_BUTTON} lg:hidden`}>
        <Menu className="h-[20px] w-[20px]" aria-hidden="true" />
      </button>

      {/* Where you are: the menu group and the pages above, then the page's name. With no min-width
          of its own the box is never narrower than its longest word, so it is the actions that move. */}
      <div className="max-w-full flex-[1_1_160px]">
        {trail.length > 0 && (
          <p className="hidden flex-wrap items-center gap-x-1.5 font-mono text-[0.625rem] uppercase tracking-[0.18em] text-ink-subtle lg:flex">
            {trail.map((c, i) => (
              <span key={c.key} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true">/</span>}
                {c.label}
              </span>
            ))}
          </p>
        )}
        <h1 className="font-display text-[0.9375rem] font-semibold break-words leading-tight text-ink lg:text-[1.0625rem] lg:tracking-[-0.02em]">
          {t(page.title.labelKey)}
        </h1>
      </div>

      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-[8px]">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? t('header.light_mode') : t('header.dark_mode')}
          className={`${ICON_BUTTON} max-sm:hidden`}
        >
          {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" aria-hidden="true" /> : <Moon className="h-[18px] w-[18px]" aria-hidden="true" />}
        </button>
        {isOpsStaff && <SupportShiftSwitch />}
        {!isMarketing && <NotificationBell />}
        <AccountMenu />
      </div>
    </header>
  );
}
