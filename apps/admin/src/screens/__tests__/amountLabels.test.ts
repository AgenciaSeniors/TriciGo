// ============================================================
// TG-120: a panel text that states an amount shows it.
// disputes.refund_limit wrote {max} with single braces, which i18next does
// not fill: the toast read "El reembolso no puede superar {max} TRC".
// ============================================================
import { describe, expect, it } from 'vitest';
import i18next from 'i18next';
import es from '@tricigo/i18n/locales/es/admin.json';
import en from '@tricigo/i18n/locales/en/admin.json';
import pt from '@tricigo/i18n/locales/pt/admin.json';
import { formatTRC } from '@tricigo/utils';

const LOCALES = { es, en, pt } as const;

describe.each(Object.entries(LOCALES))('admin amount labels in %s', (lng, admin) => {
  it('the refund limit shows the limit it was given', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng, resources: { [lng]: { admin } }, ns: ['admin'], defaultNS: 'admin', interpolation: { escapeValue: false } });
    const max = formatTRC(2500);
    const text = i18n.t('disputes.refund_limit', { max });
    expect(text).toContain(max);
    expect(text).not.toMatch(/[{}]/);
  });
});
