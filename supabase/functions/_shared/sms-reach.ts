// Who depends on one SMS provider, in words, for the emails to the team (check-sms-balance and
// check-digits-balance). It reads the table of _shared/sms.ts as the sender does: the longest prefix
// wins, and without a list D7 sends everything. In SQL, _sms_numbers_on() (00879) says the same:
// change both, and the cases of sms-reach.test.ts and of supabase/tests/00879 with them.

import { DEFAULT_CHAIN, type SmsRoutes } from './sms.ts';

export const ALL_NUMBERS = 'todos los números';

/**
 * 'only': the numbers that have no other provider. 'first': the ones it sends before any other.
 * '' when there are none; 'los +535 y +537'; 'todos los números, salvo los +535'.
 */
export function numbersOn(routes: SmsRoutes | null, provider: string, which: 'only' | 'first'): string {
  const table: Record<string, readonly string[]> = { default: DEFAULT_CHAIN, ...routes };
  const hit = (key: string) => which === 'only' ? table[key].length > 0 && table[key].every((p) => p === provider) : table[key][0] === provider;
  const prefixes = Object.keys(table).filter((key) => key !== 'default').sort();
  const above = (key: string, among: string[]) =>
    among.filter((p) => p !== key && key.startsWith(p)).sort((a, b) => a.length - b.length);
  // A prefix counts only where it says something else than what is around it.
  const changes = prefixes.filter((key) => hit(key) !== hit(above(key, prefixes).pop() ?? 'default'));
  const levels: string[][] = [];
  for (const key of changes) (levels[above(key, changes).length] ??= []).push(key);
  const words = levels.map((keys) => `los ${keys.join(', ').replace(/, ([^,]*)$/, ' y $1')}`);
  return [...(hit('default') ? [ALL_NUMBERS] : []), ...words].join(', salvo ');
}
