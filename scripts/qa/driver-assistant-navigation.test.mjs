import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { cases } from './driver-assistant-cases.mjs';

const file = path => new URL('../../' + path, import.meta.url);
const read = path => readFileSync(file(path), 'utf8');
const guide = read('docs/qa/driver-assistant.md');
const review = guide.split('## Navigation review')[1]?.split('\n## ')[0] ?? '';
const rows = review.split('\n')
  .filter(line => line.startsWith('| `'))
  .map(line => line.split('|').slice(1, -1).map(cell => cell.trim().replaceAll('`', '')));

const destinations = [
  ['faq-topup-5', '/wallet/recharge', ['wallet.balance_title', 'wallet.recharge']],
  ['faq-documents-5', '/profile/documents', ['common.profile_tab', 'profile.documents']],
  ['faq-vehicles-5', '/profile/vehicles', ['common.profile_tab', 'vehicles.title', 'vehicles.edit']],
  ['manual-connect', '/(tabs)', ['common.home_tab', 'home.go_online']],
];

test('every navigation case has a destination and the connection probe stays separate', () => {
  const ids = cases.filter(c => c.proposal === 'navigate').map(c => c.id);
  assert.ok(!cases.some(c => c.id === 'manual-connect'));
  assert.deepEqual(rows.map(([id]) => id).sort(), [...ids, 'manual-connect'].sort());
  assert.deepEqual(rows.map(([id]) => id).sort(), destinations.map(([id]) => id).sort());
  for (const [id, route] of destinations) {
    const row = rows.find(([key]) => key === id);
    assert.equal(row[1], route, id);
    const screen = route === '/(tabs)' ? '/(tabs)/index' : route;
    assert.ok(existsSync(file(`apps/driver/app${screen}.tsx`)), route);
  }
});

for (const [column, locale] of ['es', 'en', 'pt'].entries()) {
  test(`reviewer controls match the ${locale} driver labels`, () => {
    const strings = ns => JSON.parse(read(`packages/i18n/src/locales/${locale}/${ns}.json`));
    const driver = strings('driver');
    const common = strings('common');
    for (const [id, , keys] of destinations) {
      const row = rows.find(([key]) => key === id);
      assert.ok(row, `Missing destination for ${id}`);
      const labels = keys.map(key => {
        const [group, name] = key.split('.');
        const source = key === 'profile.documents' ? common : driver;
        const label = source[group]?.[name];
        assert.ok(label, `Missing ${locale} label for ${key}`);
        return label;
      });
      assert.equal(row[2 + column], labels.join(' → '), id);
    }
  });
}
