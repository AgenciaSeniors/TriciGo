import { describe, expect, it } from 'vitest';
import {
  MARKETING_HOME,
  MARKETING_ROUTES,
  OPERATOR_ROUTES,
  PANEL_ROLES,
  PANEL_ROLE_COOKIE,
  SUPER_ADMIN_ROUTES,
  canOpenPanelPath,
  isPanelRole,
  menuRole,
  panelCan,
  panelHome,
  panelRoleFromCookies,
  type PanelCapability,
  type PanelRole,
} from '../adminPanelAccess';

// Every capability once: tsc fails here when a new one is added to PanelCapability and not to this list.
const CAPABILITY_SET = {
  'detail.full': true, 'rides.act': true, 'tickets.act': true, 'cases.act': true, 'drivers.review': true,
  'fleets.review': true, 'corporate.clients': true, 'users.block': true, 'accounts.delete_pending': true,
  'moderation.act': true, 'pois.act': true, 'money.act': true, 'push.one': true, 'push.broadcast': true,
  'reviews.feature': true, 'promotions.write': true, 'promotions.approve': true, 'referrals.amounts': true,
  'referrals.rewards': true, 'riders.outreach': true, 'audit.read': true, 'weather.rain': true, 'parcels.act': true, 'help.write': true,
} satisfies Record<PanelCapability, true>;
const ALL_CAPABILITIES = Object.keys(CAPABILITY_SET) as PanelCapability[];

describe('PANEL_ROLES', () => {
  it('lists exactly the four panel roles, which the users list Team tab reads (TG-145 C)', () => {
    expect([...PANEL_ROLES]).toEqual(['admin', 'super_admin', 'marketing', 'operator']);
    for (const role of PANEL_ROLES) expect(isPanelRole(role)).toBe(true);
    for (const role of ['customer', 'driver']) expect((PANEL_ROLES as readonly string[]).includes(role)).toBe(false);
    expect(canOpenPanelPath('super_admin', '/equipo')).toBe(true);
    for (const role of ['admin', 'marketing', 'operator'] as const) expect(canOpenPanelPath(role, '/equipo')).toBe(false);
  });
});

describe('isPanelRole', () => {
  it('accepts the four panel roles', () => {
    for (const role of ['admin', 'super_admin', 'marketing', 'operator']) expect(isPanelRole(role)).toBe(true);
  });

  it('rejects every other value', () => {
    for (const role of ['customer', 'driver', '', 'Admin', 'Operator', null, undefined, 42]) expect(isPanelRole(role)).toBe(false);
  });
});

describe('canOpenPanelPath', () => {
  it('lets admins and super admins open everything', () => {
    for (const path of ['/', '/wallet', '/settings/pricing', '/promotions']) {
      expect(canOpenPanelPath('admin', path)).toBe(true);
      expect(canOpenPanelPath('super_admin', path)).toBe(true);
    }
  });

  it('lets marketing open its pages and their sub-pages', () => {
    for (const route of MARKETING_ROUTES) {
      expect(canOpenPanelPath('marketing', route)).toBe(true);
      expect(canOpenPanelPath('marketing', `${route}/abc`)).toBe(true);
    }
  });

  it('keeps marketing out of everything else', () => {
    for (const path of ['/', '/wallet', '/wallet/gifts', '/settings', '/notifications', '/content',
      '/competitors', '/earnings', '/cancellations', '/cancellations/1', '/live-map', '/fraud',
      '/businesses', '/partners', '/quests', '/audit']) {
      expect(canOpenPanelPath('marketing', path)).toBe(false);
    }
  });

  it('opens the read-only pages to marketing (00663)', () => {
    for (const path of ['/rides', '/rides/abc', '/drivers', '/drivers/abc', '/users', '/users/abc',
      '/reviews', '/support', '/disputes', '/incidents', '/incidents/abc', '/lost-found',
      '/incomplete-drivers', '/pois', '/pois/submissions', '/validation']) {
      expect(canOpenPanelPath('marketing', path)).toBe(true);
    }
  });

  it('keeps marketing out of the stuck-ride assist page under an open page', () => {
    for (const path of ['/rides/abc/assist', '/rides/abc/assist/', '/rides/abc/assist/x']) {
      expect(canOpenPanelPath('marketing', path)).toBe(false);
      expect(canOpenPanelPath('admin', path)).toBe(true);
    }
    expect(canOpenPanelPath('marketing', '/rides/abc/assistance')).toBe(true);
  });

  it('lets the operator open its pages and their sub-pages, assist included (00668)', () => {
    for (const route of OPERATOR_ROUTES) {
      expect(canOpenPanelPath('operator', route)).toBe(true);
      if (route !== '/') expect(canOpenPanelPath('operator', `${route}/abc`)).toBe(true);
    }
    for (const path of ['/rides/abc/assist', '/wallet/receipts', '/cancellations/1', '/businesses/abc']) {
      expect(canOpenPanelPath('operator', path)).toBe(true);
    }
  });

  it('pins the operator route list: changing it takes a deliberate edit here', () => {
    expect(OPERATOR_ROUTES).toEqual([
      '/', '/reports', '/launch-pulse', '/live-map', '/rides', '/support', '/incidents', '/undelivered-parcels', '/disputes',
      '/lost-found', '/drivers', '/incomplete-drivers', '/businesses', '/users', '/reviews', '/fraud',
      '/cancellations', '/wallet', '/promotions', '/referrals', '/notifications', '/missed-rides', '/vehicle-review',
      '/driver-cancellations', '/assistant', '/content/driver-faqs', '/settings/weather',
    ]);
    expect(OPERATOR_ROUTES).toHaveLength(27);
  });

  it('opens the vehicle review queue to admins and the operator, not to marketing (00745)', () => {
    for (const path of ['/vehicle-review', '/vehicle-review/x']) {
      expect(canOpenPanelPath('admin', path)).toBe(true);
      expect(canOpenPanelPath('super_admin', path)).toBe(true);
      expect(canOpenPanelPath('operator', path)).toBe(true);
      expect(canOpenPanelPath('marketing', path)).toBe(false);
    }
    // Its actions are driver onboarding's: the operator has them, marketing does not.
    expect(panelCan('operator', 'drivers.review')).toBe(true);
    expect(panelCan('marketing', 'drivers.review')).toBe(false);
  });

  it('opens what drivers ask the assistant, and the questions of Help, to the whole team (TG-38, TG-32)', () => {
    for (const role of PANEL_ROLES) {
      expect(canOpenPanelPath(role, '/assistant')).toBe(true);
      expect(canOpenPanelPath(role, '/content/driver-faqs')).toBe(true);
      expect(panelCan(role, 'help.write')).toBe(true);
    }
    // The legal pages next to them stay with admins.
    for (const role of ['operator', 'marketing'] as const) {
      expect(canOpenPanelPath(role, '/content')).toBe(false);
      expect(canOpenPanelPath(role, '/content/driver')).toBe(false);
    }
  });

  it('opens the weather page and its rain button to the operator, not to marketing (00775)', () => {
    for (const role of ['admin', 'super_admin', 'operator'] as const) {
      expect(canOpenPanelPath(role, '/settings/weather')).toBe(true);
      expect(panelCan(role, 'weather.rain')).toBe(true);
    }
    expect(canOpenPanelPath('marketing', '/settings/weather')).toBe(false);
    expect(panelCan('marketing', 'weather.rain')).toBe(false);
    // Only that page: the rest of the settings stays with admins.
    for (const path of ['/settings', '/settings/pricing', '/settings/platform-config', '/settings/weatherx']) {
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
  });

  it('keeps marketing out of the missed-ride page (it lists phones)', () => {
    expect(canOpenPanelPath('marketing', '/missed-rides')).toBe(false);
    expect(panelCan('marketing', 'riders.outreach')).toBe(false);
    expect(canOpenPanelPath('operator', '/missed-rides')).toBe(true);
  });

  it('keeps the operator out of gifts, settings, team, audit, earnings and marketing pages', () => {
    for (const path of ['/wallet/gifts', '/wallet/gifts/x', '/settings', '/settings/pricing', '/equipo',
      '/audit', '/earnings', '/pois', '/campaigns', '/announcements', '/blog',
      '/content', '/segments', '/funnel', '/code-performance', '/validation', '/partners', '/quests',
      '/competitors', '/preview']) {
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
  });

  it('does not take a longer name for a sub-page', () => {
    expect(canOpenPanelPath('marketing', '/promotionsx')).toBe(false);
    expect(canOpenPanelPath('marketing', '/blog-admin')).toBe(false);
    expect(canOpenPanelPath('operator', '/ridesx')).toBe(false);
    // Pins the end of the gifts deny pattern: only /wallet/gifts and its sub-pages are denied.
    expect(canOpenPanelPath('operator', '/wallet/giftsx')).toBe(true);
  });

  it('opens the Equipo page and its sub-pages only for super admins', () => {
    for (const path of ['/equipo', '/equipo/x']) {
      expect(canOpenPanelPath('super_admin', path)).toBe(true);
      expect(canOpenPanelPath('admin', path)).toBe(false);
      expect(canOpenPanelPath('marketing', path)).toBe(false);
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
    expect(SUPER_ADMIN_ROUTES).toContain('/equipo');
  });

  it('opens the Moto Deportiva page and its sub-pages only for super admins', () => {
    for (const path of ['/moto-deportiva', '/moto-deportiva/x']) {
      expect(canOpenPanelPath('super_admin', path)).toBe(true);
      expect(canOpenPanelPath('admin', path)).toBe(false);
      expect(canOpenPanelPath('marketing', path)).toBe(false);
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
    expect(SUPER_ADMIN_ROUTES).toContain('/moto-deportiva');
  });

  it('does not take a longer name for the Equipo page', () => {
    expect(canOpenPanelPath('admin', '/equipos')).toBe(true);
  });

  it('lets no other role open anything, even if the middleware check is skipped', () => {
    for (const role of ['customer', 'driver', '', 'Admin']) {
      for (const path of ['/', '/wallet', '/promotions']) {
        expect(canOpenPanelPath(role as PanelRole, path)).toBe(false);
      }
    }
  });
});

describe('canOpenPanelPath on encoded and odd paths', () => {
  it('keeps the operator out of the gifts pages however the path is written', () => {
    for (const path of ['/wallet/%67ifts', '/wallet/gift%73', '/wallet/./gifts', '/wallet/x/../gifts', '/wallet\\gifts']) {
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
  });

  it('does not let a leading double slash or an encoded name past the allow-list', () => {
    for (const path of ['//settings', '//equipo', '/%73ettings', '/abc']) {
      expect(canOpenPanelPath('operator', path)).toBe(false);
    }
  });

  it('opens nothing when the path cannot be decoded', () => {
    expect(canOpenPanelPath('operator', '/rides/%E0%A4%A')).toBe(false);
  });

  it('keeps marketing out of the assist page when it is percent-encoded', () => {
    expect(canOpenPanelPath('marketing', '/rides/x/%61ssist')).toBe(false);
  });

  it('keeps the Equipo page for super admins when it is percent-encoded', () => {
    expect(canOpenPanelPath('admin', '/%65quipo')).toBe(false);
    expect(canOpenPanelPath('super_admin', '/%65quipo')).toBe(true);
  });

  it('refuses a path whose encoded separators could change the page the lists see', () => {
    for (const path of ['/rides/x%2Fy/assist', '/rides/x%5Cy/assist',
      '/rides/3f1c2b4a-0000-4000-8000-000000000001%2F../assist', '/rides/x%2F..%2F/assist']) {
      expect(canOpenPanelPath('marketing', path)).toBe(false);
    }
    expect(canOpenPanelPath('operator', '/wallet%2Fgifts')).toBe(false);
  });

  it('still opens the ordinary pages', () => {
    for (const path of ['/rides/abc', '/rides/abc/', '/wallet/receipts']) {
      expect(canOpenPanelPath('operator', path)).toBe(true);
    }
    expect(canOpenPanelPath('admin', '/settings/pricing')).toBe(true);
  });
});

describe('panelHome and menuRole', () => {
  it('sends marketing to the launch pulse, admins and operators to the dashboard', () => {
    expect(panelHome('marketing')).toBe(MARKETING_HOME);
    expect(canOpenPanelPath('marketing', MARKETING_HOME)).toBe(true);
    expect(panelHome('admin')).toBe('/');
    expect(panelHome('super_admin')).toBe('/');
    expect(panelHome('operator')).toBe('/');
    expect(canOpenPanelPath('operator', '/')).toBe(true);
  });

  it('uses the least privileged menus when the role is unknown', () => {
    expect(menuRole(null)).toBe('marketing');
    expect(menuRole(undefined)).toBe('marketing');
    expect(menuRole('admin')).toBe('admin');
    expect(menuRole('operator')).toBe('operator');
  });
});

describe('panelRoleFromCookies', () => {
  it('reads the role the middleware wrote', () => {
    expect(panelRoleFromCookies(`a=1; ${PANEL_ROLE_COOKIE}=marketing; b=2`)).toBe('marketing');
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=super_admin`)).toBe('super_admin');
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=operator`)).toBe('operator');
  });

  it('ignores a value that is not a panel role', () => {
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=customer`)).toBeNull();
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=`)).toBeNull();
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=admin%00`)).toBeNull();
  });

  it('does not take another cookie whose name ends the same way', () => {
    expect(panelRoleFromCookies(`x${PANEL_ROLE_COOKIE}=admin`)).toBeNull();
  });

  it('is null without the cookie or without cookies at all', () => {
    expect(panelRoleFromCookies('a=1; b=2')).toBeNull();
    expect(panelRoleFromCookies('')).toBeNull();
    expect(panelRoleFromCookies(undefined)).toBeNull();
  });

  it('does not throw on a value that is not valid URI encoding', () => {
    expect(panelRoleFromCookies(`${PANEL_ROLE_COOKIE}=%E0%A4%A`)).toBeNull();
  });
});

describe('panelCan', () => {
  it('gives admins and super admins every capability', () => {
    for (const cap of ALL_CAPABILITIES) {
      expect(panelCan('admin', cap)).toBe(true);
      expect(panelCan('super_admin', cap)).toBe(true);
    }
  });

  it('gives marketing tickets, promotions, the referral amounts and the questions of Help, and nothing else', () => {
    const granted = ALL_CAPABILITIES.filter((cap) => panelCan('marketing', cap));
    expect(granted).toEqual(['tickets.act', 'promotions.write', 'referrals.amounts', 'help.write']);
  });

  it('gives the operator the detail pages, live rides, onboarding, support, cases, blocks, moderation, one-person pushes, missed-ride outreach (deliveries 1 to 4, 00674), the rain button (00775), undelivered parcels (00873) and the questions of Help (00800)', () => {
    const granted = ALL_CAPABILITIES.filter((cap) => panelCan('operator', cap));
    expect(granted).toEqual(['detail.full', 'rides.act', 'tickets.act', 'cases.act', 'drivers.review',
      'fleets.review', 'users.block', 'accounts.delete_pending', 'moderation.act', 'push.one', 'riders.outreach',
      'weather.rain', 'parcels.act', 'help.write']);
  });

  it('never gives the operator money, broadcasts, featured reviews, promotions, referral rewards or the audit log', () => {
    for (const cap of ['money.act', 'push.broadcast', 'reviews.feature', 'promotions.write', 'promotions.approve',
      'referrals.amounts', 'referrals.rewards', 'audit.read', 'corporate.clients', 'pois.act'] as PanelCapability[]) {
      expect(panelCan('operator', cap)).toBe(false);
    }
  });

  it('gives nothing to an unknown role', () => {
    for (const cap of ALL_CAPABILITIES) {
      expect(panelCan(null, cap)).toBe(false);
      expect(panelCan(undefined, cap)).toBe(false);
      expect(panelCan('customer' as PanelRole, cap)).toBe(false);
    }
  });
});
