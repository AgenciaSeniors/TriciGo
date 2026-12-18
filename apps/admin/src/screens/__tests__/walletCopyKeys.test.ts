// ============================================================
// TG-120, round 1 (R1-01): the texts of the adjust-balance modal and of the
// receipts page had no entry in any admin.json, so English and Portuguese
// showed the Spanish defaultValue ("saldo de trabajo del conductor").
// Each key has to exist in es, en and pt, and en/pt must not be Spanish copies.
// ============================================================
import { describe, expect, it } from 'vitest';
import i18next from 'i18next';
import es from '@tricigo/i18n/locales/es/admin.json';
import en from '@tricigo/i18n/locales/en/admin.json';
import pt from '@tricigo/i18n/locales/pt/admin.json';

const LOCALES = { es, en, pt } as const;

const KEYS = [
  'admin_ops.account_customer',
  'admin_ops.account_driver',
  'admin_ops.amount_label',
  'admin_ops.reason_hint',
  'admin_ops.preview_driver',
  'admin_ops.preview_customer',
  'receipts.kpi_total_tc',
  'receipts.col_tc',
] as const;

async function instance(lng: string, admin: typeof es) {
  const i18n = i18next.createInstance();
  await i18n.init({ lng, resources: { [lng]: { admin } }, ns: ['admin'], defaultNS: 'admin', fallbackLng: false });
  return i18n;
}

describe.each(Object.entries(LOCALES))('wallet copy keys in %s', (lng, admin) => {
  it.each(KEYS)('%s exists without a defaultValue', async (key) => {
    const i18n = await instance(lng, admin);
    expect(i18n.exists(key)).toBe(true);
  });
});

describe('wallet copy keys are translated', () => {
  // receipts.col_tc is the currency name itself, the same in every language.
  it.each(KEYS.filter((k) => k !== 'receipts.col_tc'))('%s differs from Spanish in en and pt', async (key) => {
    const [esI, enI, ptI] = await Promise.all([instance('es', es), instance('en', en), instance('pt', pt)]);
    expect(enI.t(key)).not.toBe(esI.t(key));
    expect(ptI.t(key)).not.toBe(esI.t(key));
  });
});
