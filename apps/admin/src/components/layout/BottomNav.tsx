'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Headphones, LayoutDashboard, Map, MapPin, Megaphone, MoreHorizontal, Newspaper, Rocket, Ticket } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { menuRole } from '@tricigo/utils/adminPanelAccess';
import { useSidebar } from './SidebarContext';
import { usePanelRole } from '@/lib/panelRole';

type Item = {
  href: string;
  labelKey: string;
  icon: LucideIcon;
  matchPrefix?: boolean;
  /** Shown under the icon when the full name does not fit a fifth of a phone screen. */
  shortLabelKey?: string;
};

const ITEMS: Item[] = [
  { href: '/', labelKey: 'sidebar.dashboard', shortLabelKey: 'sidebar.dashboard_short', icon: LayoutDashboard },
  { href: '/rides', labelKey: 'sidebar.rides', icon: Map, matchPrefix: true },
  { href: '/live-map', labelKey: 'sidebar.live_map', shortLabelKey: 'sidebar.live_map_short', icon: MapPin, matchPrefix: true },
  { href: '/support', labelKey: 'sidebar.support', icon: Headphones, matchPrefix: true },
];

/** Marketing's tabs: its home and the three pages it works in most. */
const MARKETING_ITEMS: Item[] = [
  { href: '/launch-pulse', labelKey: 'sidebar.launch_pulse', shortLabelKey: 'sidebar.launch_pulse_short', icon: Rocket, matchPrefix: true },
  { href: '/promotions', labelKey: 'sidebar.promotions', icon: Ticket, matchPrefix: true },
  { href: '/campaigns', labelKey: 'sidebar.campaigns', icon: Megaphone, matchPrefix: true },
  { href: '/blog', labelKey: 'sidebar.blog', icon: Newspaper, matchPrefix: true },
];

const TAB = 'flex min-h-[56px] w-full flex-col items-center justify-center gap-1 px-0.5 py-1.5 font-medium transition-colors focus-visible:-outline-offset-2';
// The words grow with the text only as far as a fifth of the screen lets them: five tabs cannot
// hold 200 % text, and a cut word says less than a small one. The menu («Más») has every name in full.
const WORD = 'whitespace-nowrap text-[length:min(0.6875rem,16cqi)] leading-tight';

/** Phones and tablets: the pages used most, always at hand. From lg up the side menu is in view. */
export function BottomNav() {
  const pathname = usePathname();
  const { isOpen, toggle } = useSidebar();
  const { t } = useTranslation('admin');
  const { role } = usePanelRole();
  const items = menuRole(role) === 'marketing' ? MARKETING_ITEMS : ITEMS;

  return (
    <nav
      aria-label={t('header.mobile_navigation')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface-elevated/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
    >
      <ul className="mx-auto grid max-w-2xl grid-cols-5">
        {items.map((item) => {
          const active = item.matchPrefix
            ? pathname.startsWith(item.href)
            : pathname === item.href;
          const label = t(item.labelKey);
          return (
            <li key={item.href} className="min-w-0 [container-type:inline-size]">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                // The full name stays in aria-label; only the visible text is shortened.
                aria-label={label}
                className={`${TAB} ${active ? 'text-primary-700 dark:text-primary-400' : 'text-ink-muted hover:text-ink'}`}
              >
                <span className="relative">
                  <item.icon className="h-[20px] w-[20px]" strokeWidth={active ? 2.2 : 1.75} aria-hidden="true" />
                  {active && (
                    <span
                      className="absolute -top-[7px] left-1/2 h-[4px] w-[4px] -translate-x-1/2 rounded-full bg-primary-500"
                      aria-hidden="true"
                    />
                  )}
                </span>
                <span className={WORD}>{item.shortLabelKey ? t(item.shortLabelKey) : label}</span>
              </Link>
            </li>
          );
        })}
        <li className="min-w-0 [container-type:inline-size]">
          <button
            type="button"
            onClick={toggle}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-label={`${t('sidebar.more')}: ${t('sidebar.open_menu')}`}
            className={`${TAB} text-ink-muted hover:text-ink`}
          >
            <MoreHorizontal className="h-[20px] w-[20px]" strokeWidth={1.75} aria-hidden="true" />
            <span className={WORD}>{t('sidebar.more')}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
