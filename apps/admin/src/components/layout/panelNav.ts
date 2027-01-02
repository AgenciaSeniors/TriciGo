// ============================================================
// The panel's page names: one list for the menu and the header (TG-148).
//
// The header used to keep its own names, which drifted from the menu's
// («Pasajeros» in the header, «Usuarios» in the menu), fell back to the English
// route for any page it did not list («partners») and showed the raw id as the
// title of a detail page. Now the menu below is the source: the sidebar draws
// it, and the header names a page by its menu entry. Pages the menu does not
// link to (a detail page, a settings page) are in OTHER_PAGES, named for what
// they show. Every name is a key of the `admin` namespace; the Spanish text is
// in packages/i18n/src/locales/es/admin.json.
//
// A page added under src/app needs an entry here: the header test
// (src/screens/__tests__/panelHeader.screen.test.tsx) walks every page.
// ============================================================

import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bike,
  Building2,
  Car,
  CarFront,
  ClipboardList,
  CloudRain,
  DollarSign,
  FileText,
  Gauge,
  Gift,
  Headphones,
  LayoutDashboard,
  Map,
  MapPin,
  Megaphone,
  MessageCircleQuestion,
  MessagesSquare,
  Newspaper,
  PackageSearch,
  PackageX,
  PhoneMissed,
  Ban,
  Receipt,
  Rocket,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Ticket,
  TrendingUp,
  Trophy,
  UserCog,
  UserRoundX,
  Users,
  Wallet,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface PanelNavItem {
  href: string;
  /** Key in the `admin` namespace: the name in the menu and in the header. */
  labelKey: string;
  icon: LucideIcon;
  /**
   * A feature flag that has to be on for the menu to show the entry. The route stays reachable
   * and keeps its name in the header (TG-138: /disputes and /lost-found while their features are off).
   */
  flag?: string;
}

export interface PanelNavGroup {
  id: string;
  titleKey: string;
  /** Two-digit marker shown next to the group header (editorial accent). */
  tag: string;
  items: PanelNavItem[];
}

export const PANEL_NAV: PanelNavGroup[] = [
  {
    id: 'overview',
    tag: '01',
    titleKey: 'sidebar.group.overview',
    items: [
      { href: '/', labelKey: 'sidebar.dashboard', icon: LayoutDashboard },
      { href: '/live-map', labelKey: 'sidebar.live_map', icon: MapPin },
      { href: '/launch-pulse', labelKey: 'sidebar.launch_pulse', icon: Rocket },
    ],
  },
  {
    id: 'operations',
    tag: '02',
    titleKey: 'sidebar.group.operations',
    items: [
      { href: '/rides', labelKey: 'sidebar.rides', icon: Map },
      { href: '/support', labelKey: 'sidebar.support', icon: Headphones },
      { href: '/assistant', labelKey: 'sidebar.assistant', icon: MessagesSquare },
      { href: '/incidents', labelKey: 'sidebar.incidents', icon: AlertTriangle },
      // 00873: the parcels of the businesses that could not be delivered.
      { href: '/undelivered-parcels', labelKey: 'sidebar.undelivered_parcels', icon: PackageX },
      { href: '/cancellations', labelKey: 'sidebar.cancellations', icon: ShieldAlert },
      { href: '/disputes', labelKey: 'sidebar.disputes', icon: Scale, flag: 'formal_disputes_enabled' },
      { href: '/lost-found', labelKey: 'sidebar.lost_found', icon: PackageSearch, flag: 'lost_and_found_enabled' },
      { href: '/fraud', labelKey: 'sidebar.fraud', icon: ShieldAlert },
      { href: '/validation', labelKey: 'sidebar.validation', icon: ShieldCheck },
      // TG-168: the operator declares rain here when the automatic surcharge misses it.
      { href: '/settings/weather', labelKey: 'sidebar.weather', icon: CloudRain },
    ],
  },
  {
    id: 'people',
    tag: '03',
    titleKey: 'sidebar.group.people',
    items: [
      { href: '/drivers', labelKey: 'sidebar.drivers', icon: Car },
      { href: '/vehicle-review', labelKey: 'sidebar.vehicle_review', icon: CarFront },
      { href: '/incomplete-drivers', labelKey: 'sidebar.incomplete_drivers', icon: UserRoundX },
      { href: '/missed-rides', labelKey: 'sidebar.missed_rides', icon: PhoneMissed },
      { href: '/driver-cancellations', labelKey: 'sidebar.driver_cancellations', icon: Ban },
      { href: '/users', labelKey: 'sidebar.users', icon: Users },
      { href: '/wallet', labelKey: 'sidebar.wallet', icon: Wallet },
      { href: '/wallet/receipts', labelKey: 'sidebar.wallet_receipts', icon: Receipt },
      { href: '/wallet/gifts', labelKey: 'sidebar.gifts', icon: Gift },
      { href: '/earnings', labelKey: 'sidebar.earnings', icon: DollarSign },
      { href: '/reviews', labelKey: 'sidebar.reviews', icon: Star },
    ],
  },
  {
    id: 'growth',
    tag: '04',
    titleKey: 'sidebar.group.growth',
    items: [
      { href: '/campaigns', labelKey: 'sidebar.campaigns', icon: Megaphone },
      { href: '/promotions', labelKey: 'sidebar.promotions', icon: Ticket },
      { href: '/segments', labelKey: 'sidebar.segments', icon: Users },
      { href: '/referrals', labelKey: 'sidebar.referrals', icon: Gift },
      { href: '/code-performance', labelKey: 'sidebar.code_performance', icon: Gauge },
      { href: '/quests', labelKey: 'sidebar.quests', icon: Trophy },
      { href: '/funnel', labelKey: 'sidebar.funnel', icon: TrendingUp },
      { href: '/businesses', labelKey: 'sidebar.businesses', icon: Building2 },
    ],
  },
  {
    id: 'content',
    tag: '05',
    titleKey: 'sidebar.group.content',
    items: [
      { href: '/content', labelKey: 'sidebar.content', icon: FileText },
      { href: '/content/driver-faqs', labelKey: 'sidebar.driver_faqs', icon: MessageCircleQuestion },
      { href: '/blog', labelKey: 'sidebar.blog', icon: Newspaper },
      { href: '/announcements', labelKey: 'sidebar.announcements', icon: Sparkles },
      { href: '/notifications', labelKey: 'sidebar.notifications', icon: Bell },
      { href: '/pois', labelKey: 'sidebar.pois', icon: MapPin },
      { href: '/partners', labelKey: 'sidebar.partners', icon: Gift },
    ],
  },
  {
    id: 'system',
    tag: '06',
    titleKey: 'sidebar.group.system',
    items: [
      { href: '/reports', labelKey: 'sidebar.reports', icon: BarChart3 },
      { href: '/audit', labelKey: 'sidebar.audit', icon: ClipboardList },
      { href: '/settings/cities', labelKey: 'sidebar.cities', icon: MapPin },
      { href: '/settings', labelKey: 'sidebar.settings', icon: Settings },
      { href: '/equipo', labelKey: 'sidebar.team', icon: UserCog },
      { href: '/moto-deportiva', labelKey: 'sidebar.moto_deportiva', icon: Bike },
    ],
  },
];

/**
 * Pages the menu does not link to, by route as in src/app (`[id]` stands for an id).
 * A detail page is named for the object it shows, never by its id.
 */
const OTHER_PAGES: Record<string, string> = {
  '/rides/[id]': 'header.detail.ride',
  '/rides/[id]/assist': 'header.page.ride_assist',
  '/drivers/[id]': 'header.detail.driver',
  '/users/[id]': 'header.detail.user',
  '/incidents/[id]': 'header.detail.incident',
  '/cancellations/[id]': 'header.detail.case',
  '/businesses/[id]': 'header.detail.business',
  // Opened from the cards of the settings page: named as the card names them.
  '/settings/service-types': 'settings_hub.section_service_types_title',
  '/settings/zones': 'settings_hub.section_zones_title',
  '/settings/pricing': 'settings_hub.section_pricing_title',
  '/settings/exchange-rate': 'settings_hub.section_exchange_title',
  '/settings/automation': 'settings_hub.section_automation_title',
  '/settings/feature-flags': 'settings_hub.section_feature_flags_title',
  '/settings/experiments': 'settings_hub.section_experiments_title',
  '/settings/platform-config': 'settings_hub.section_platform_config_title',
  '/pois/submissions': 'header.page.poi_submissions',
  // Out of the menu: the competitor observatory was never deployed in production (TG-138).
  '/competitors': 'sidebar.competitors',
};

/** An address that is no page of the panel (Next shows not-found.tsx under the header). */
const NOT_FOUND_KEY = 'header.page.not_found';

interface Route {
  segments: string[];
  labelKey: string;
  /** How many segments stand for an id: a fixed route wins over one with an id. */
  ids: number;
  groupTitleKey: string | null;
}

const toSegments = (path: string) => path.split('/').filter(Boolean);
const isIdSegment = (s: string) => s.startsWith('[') && s.endsWith(']');

const ROUTES: Route[] = [
  ...PANEL_NAV.flatMap((group) =>
    group.items.map((item) => ({
      segments: toSegments(item.href),
      labelKey: item.labelKey,
      ids: 0,
      groupTitleKey: group.titleKey,
    })),
  ),
  ...Object.entries(OTHER_PAGES).map(([route, labelKey]) => {
    const segments = toSegments(route);
    return { segments, labelKey, ids: segments.filter(isIdSegment).length, groupTitleKey: null };
  }),
];

function findRoute(segments: string[]): Route | null {
  let best: Route | null = null;
  for (const route of ROUTES) {
    if (route.segments.length !== segments.length) continue;
    const matches = route.segments.every((s, i) => isIdSegment(s) || s === segments[i]);
    if (matches && (!best || route.ids < best.ids)) best = route;
  }
  return best;
}

export interface PanelCrumb {
  href: string;
  labelKey: string;
}

export interface PanelPageName {
  /** The menu group the page sits under, e.g. «Operación»; null outside the menu. */
  groupTitleKey: string | null;
  /** The pages above this one, outermost first: «Viajes» above a ride. */
  parents: PanelCrumb[];
  /** This page's name. */
  title: PanelCrumb;
}

/** What the header calls the page at `pathname`, from the same names as the menu. */
export function panelPageName(pathname: string): PanelPageName {
  const segments = toSegments(pathname);
  const crumbs: PanelCrumb[] = [];
  let groupTitleKey: string | null = null;
  // `/` and every address above this one that is a page of its own: /rides, /rides/<id>, /rides/<id>/assist.
  for (let depth = segments.length === 0 ? 0 : 1; depth <= segments.length; depth++) {
    const route = findRoute(segments.slice(0, depth));
    if (!route) continue;
    if (crumbs.length === 0) groupTitleKey = route.groupTitleKey;
    crumbs.push({ href: `/${segments.slice(0, depth).join('/')}`, labelKey: route.labelKey });
  }
  // The last segment has to be a page: /rides/<id>/whatever is a 404 under the ride's name otherwise.
  const last = crumbs[crumbs.length - 1];
  const lastIsThisPage = last !== undefined && last.href === `/${segments.join('/')}`;
  if (!lastIsThisPage) {
    return { groupTitleKey, parents: crumbs, title: { href: pathname, labelKey: NOT_FOUND_KEY } };
  }
  return { groupTitleKey, parents: crumbs.slice(0, -1), title: last };
}
