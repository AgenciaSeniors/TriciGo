// ============================================================
// TG-120: panel texts that state an amount or its unit say what the code
// does with it.
//   - disputes.refund_limit wrote {max} with single braces, which i18next does
//     not fill: the toast read "El reembolso no puede superar {max} TRC".
//   - quests.form_reward said "centavos CUP", but reward_cup is whole CUP
//     (quests/page.tsx saves parseInt of the field and shows it with "CUP").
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

  it('the quest reward is entered in whole CUP, not centavos', () => {
    expect(admin.quests.form_reward).not.toMatch(/centavo|cents/i);
    expect(admin.quests.form_reward).toMatch(/CUP/);
  });
});
