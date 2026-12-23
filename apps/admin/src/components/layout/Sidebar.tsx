'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n';
import { promotionService, useFeatureFlag } from '@tricigo/api';
import { canOpenPanelPath, menuRole, panelCan, panelHome } from '@tricigo/utils/adminPanelAccess';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useSidebar } from './SidebarContext';
import { PANEL_NAV } from './panelNav';
import { focusableIn, openWindow } from '@/components/ui/dialogFocus';
import { usePanelRole } from '@/lib/panelRole';

function isItemActive(pathname: string, href: string) {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar() {
  const pathname = usePathname();
  const { t } = useTranslation('admin');
  const { isOpen, close, isCollapsed, toggleCollapsed } = useSidebar();
  const { role } = usePanelRole();
  const panelRole = menuRole(role);
  // Entries of features that are off stay out of the menu (their routes still open). Hidden while
  // the flag loads or cannot be read: an entry that appears late is better than one that leads to
  // an empty list. One hook per flag of panelNav.ts.
  const disputesOn = useFeatureFlag('formal_disputes_enabled');
  const lostFoundOn = useFeatureFlag('lost_and_found_enabled');
  const groups = useMemo(() => {
    const flags: Record<string, boolean> = {
      formal_disputes_enabled: disputesOn,
      lost_and_found_enabled: lostFoundOn,
    };
    return PANEL_NAV.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => canOpenPanelPath(panelRole, item.href) && (!item.flag || flags[item.flag] === true),
      ),
    })).filter((group) => group.items.length > 0);
  }, [panelRole, disputesOn, lostFoundOn]);

  // Promotions marketing left waiting: a dot on the menu item, for the people who approve them.
  // Counted when the panel opens, every 2 minutes and when the promotions page changes one;
  // not on every page change (that was one more request per navigation, 2026-10-12).
  const [pendingPromotions, setPendingPromotions] = useState(0);
  useEffect(() => {
    if (!panelCan(panelRole, 'promotions.approve')) return;
    let cancelled = false;
    let latest = 0;
    const recount = () => {
      const call = ++latest;
      promotionService.countPendingApproval().then((n) => {
        if (!cancelled && call === latest) setPendingPromotions(n);
      });
    };
    recount();
    const timer = setInterval(recount, 120_000);
    // The promotions page announces an approval, a saved draft or a delete, so the dot clears right away.
    window.addEventListener('tricigo:promotions-changed', recount);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('tricigo:promotions-changed', recount);
    };
  }, [panelRole]);

  // Under lg the open menu is a window over the page: Tab stays in it, Escape closes it and the
  // focus goes back to the button that opened it.
  const asideRef = useRef<HTMLElement>(null);
  // Not a layout effect: its cleanup runs while React updates the page, and the menu stays in it, so
  // React gave the focus back to the link that had it instead of leaving it on the button.
  useEffect(() => {
    const aside = asideRef.current;
    if (!isOpen || !aside) return;
    const closed = openWindow(aside, close);
    (aside.querySelector<HTMLElement>('[aria-current="page"]') ?? focusableIn(aside)[0])?.focus();
    // Turned or widened to lg: the menu is part of the page again.
    const wide = window.matchMedia?.('(min-width: 1024px)');
    const onChange = () => {
      if (wide?.matches) close();
    };
    wide?.addEventListener('change', onChange);
    return () => {
      wide?.removeEventListener('change', onChange);
      closed();
    };
  }, [isOpen, close]);

  // In rem: the menu grows with the text instead of cutting its names. Its margins and icons do not,
  // so the width it wins goes to the words.
  // Never more than a quarter of the screen: with text at 200 % it took 544 px of a 1366 px screen.
  const width = isCollapsed ? 'lg:w-[4.5rem]' : 'lg:w-[min(17rem,max(272px,22vw))]';

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden animate-fade-in"
          onClick={close}
          aria-hidden="true"
        />
      )}

      {/* Closed, it is invisible and not only off the screen: its links must not take Tab or be
          read out. It stays visible until it has slid away, and shows at once when it opens. */}
      <aside
        ref={asideRef}
        aria-label={t('header.side_menu')}
        role={isOpen ? 'dialog' : undefined}
        aria-modal={isOpen || undefined}
        className={`
          group/sidebar fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] flex-shrink-0
          flex flex-col bg-surface-elevated border-r border-line duration-300 ease-out
          lg:visible lg:static lg:max-w-none lg:translate-x-0 lg:transition-[width] ${width}
          ${isOpen
            ? 'translate-x-0 shadow-elev-3 transition-transform'
            : 'invisible -translate-x-full transition-[transform,visibility]'}
        `}
        data-collapsed={isCollapsed ? 'true' : 'false'}
      >
        {/* Brand */}
        <div className="relative flex items-center gap-2.5 border-b border-line px-[16px] py-5">
          <Link href={panelHome(panelRole)} className="flex min-w-0 items-center gap-2.5" aria-label="TriciGo Admin">
            <span className="relative flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-500 to-primary-700 font-display text-[18px] font-bold text-white shadow-glow-primary">
              T
              <span className="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-pulse-ring rounded-full bg-success/70" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-success" />
              </span>
            </span>
            {!isCollapsed && (
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-display text-[0.9375rem] font-semibold tracking-tight text-ink">
                  TriciGo<span className="text-primary-500">.</span>
                </span>
                <span className="text-[0.625rem] font-medium uppercase tracking-[0.08em] text-ink-subtle">
                  {t('sidebar.admin_panel')}
                </span>
              </span>
            )}
          </Link>

          <button
            type="button"
            onClick={close}
            className="ml-auto inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken hover:text-ink lg:hidden"
            aria-label={t('sidebar.close_menu')}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation */}
        <nav aria-label={t('header.main_navigation')} className="flex-1 overflow-y-auto px-[12px] py-4">
          <ul className="space-y-6">
            {groups.map((group) => (
              <li key={group.id}>
                {!isCollapsed && (
                  <div className="mb-2 flex items-baseline gap-2 px-[12px]">
                    <span className="font-mono text-[0.625rem] font-medium text-ink-subtle" aria-hidden="true">
                      {group.tag}
                    </span>
                    <h3 className="text-[0.625rem] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                      {t(group.titleKey)}
                    </h3>
                    <span className="flex-1 border-t border-dashed border-line" aria-hidden="true" />
                  </div>
                )}
                {isCollapsed && <div className="mx-auto my-3 h-px w-6 bg-line" />}
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = isItemActive(pathname, item.href);
                    const label = t(item.labelKey);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={close}
                          aria-current={active ? 'page' : undefined}
                          title={isCollapsed ? label : undefined}
                          className={`
                            group/item relative flex min-h-11 items-center gap-[12px] rounded-xl px-[12px] py-2 text-[0.8125rem] font-medium leading-tight transition-colors duration-200 focus-visible:-outline-offset-2 lg:min-h-9
                            ${active
                              ? 'bg-gradient-to-r from-primary-500/[0.12] via-primary-500/[0.06] to-transparent text-primary-700 dark:text-primary-400'
                              : 'text-ink-muted hover:bg-surface-sunken hover:text-ink'}
                            ${isCollapsed ? 'lg:justify-center lg:px-0 lg:py-2.5' : ''}
                          `}
                        >
                          {active && (
                            <span
                              className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-primary-500"
                              aria-hidden="true"
                            />
                          )}
                          <item.icon
                            className={`h-[18px] w-[18px] flex-shrink-0 transition-transform duration-200 group-hover/item:scale-110 ${active ? 'scale-110' : ''}`}
                            strokeWidth={active ? 2.2 : 1.75}
                            aria-hidden="true"
                          />
                          {/* Wraps: a cut name is a page nobody finds. The icon rail keeps it for screen readers. */}
                          <span className={`min-w-0 [overflow-wrap:anywhere] ${isCollapsed ? 'lg:sr-only' : ''}`}>
                            {label}
                          </span>
                          {item.href === '/promotions' && pendingPromotions > 0 && (
                            <>
                              <span
                                aria-hidden="true"
                                className={`ml-auto h-2 w-2 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400 ${isCollapsed ? 'lg:absolute lg:right-2 lg:top-2 lg:ml-0' : ''}`}
                              />
                              <span className="sr-only">
                                {t('promotions.pending_dot', { defaultValue: 'Hay promociones esperando aprobación' })}
                              </span>
                            </>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </nav>

        {/* Footer */}
        <div
          className={`flex items-center border-t border-line px-[12px] py-3 ${isCollapsed ? 'lg:justify-center' : 'justify-between'}`}
        >
          {!isCollapsed && (
            <div className="flex flex-col">
              <span className="font-editorial text-[0.8125rem] italic text-ink">
                Cuba, en movimiento
              </span>
              <span className="text-[0.625rem] text-ink-subtle">TriciGo · v0.1</span>
            </div>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken hover:text-ink lg:inline-flex"
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          >
            {isCollapsed ? <PanelLeftOpen className="h-4 w-4" aria-hidden="true" /> : <PanelLeftClose className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </aside>
    </>
  );
}
