import { describe, expect, it } from 'vitest';
import en from '../../../../../packages/i18n/src/locales/en/admin.json';
import es from '../../../../../packages/i18n/src/locales/es/admin.json';
import pt from '../../../../../packages/i18n/src/locales/pt/admin.json';

describe.each([
  { locale: 'es', copy: es, warning: /aviso|alerta/i },
  { locale: 'en', copy: en, warning: /alert|warning/i },
  { locale: 'pt', copy: pt, warning: /aviso|alerta/i },
])('team digest setting help ($locale)', ({ copy, warning }) => {
  const help = copy.platform_config.team_digest_enabled_help;

  it('includes every recipient role from team_digest_recipients (00668)', () => {
    // Check whole words so super_admin cannot stand in for admin.
    for (const role of ['super_admin', 'admin', 'marketing', 'operator']) {
      expect(help).toMatch(new RegExp(`\\b${role}\\b`));
    }
  });

  it('gives only the two Cuba dispatch times and warns about late activation', () => {
    // The hourly cron runs at minute five, with the dispatch window set by 00656.
    const times = new Set(help.match(/\b\d{1,2}:\d{2}\b/g));
    expect(times).toEqual(new Set(['07:05', '08:05']));
    expect(help).toMatch(/Cuba|Habana|Havana/);
    expect(help).toMatch(warning);
  });
});
