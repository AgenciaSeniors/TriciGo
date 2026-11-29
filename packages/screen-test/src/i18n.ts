// Screen tests — the text a screen shows for a translation key, in Spanish.
//
// Throws when the key is missing: i18next would return the key itself, and a
// test comparing the screen against that would pass while the person reads
// "auth.sms_paused" on the phone.
import { i18n } from '@tricigo/i18n';

export function tr(key: string, options: Record<string, unknown> & { ns?: string } = {}): string {
  const ns = options.ns ?? 'common';
  if (!i18n.exists(key, { ns, lng: 'es' })) {
    throw new Error(`screen test: missing translation ${ns}:${key} in es`);
  }
  return String(i18n.t(key, { ...options, ns, lng: 'es' }));
}
