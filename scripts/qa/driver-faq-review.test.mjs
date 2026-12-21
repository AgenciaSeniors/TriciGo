import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { cases } from './driver-assistant-cases.mjs';

const cli = fileURLToPath(new URL('./driver-faq-review.mjs', import.meta.url));
const source = new URL('../../docs/qa/tg38-driver-faqs.json', import.meta.url);
const topics = new Set(cases.filter(row => row.id.startsWith('faq-')).map(row => row.id.split('-')[1]));

function run(...args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
}

test('all driver themes have separate draft copy and translated guide references', () => {
  const draft = JSON.parse(readFileSync(source, 'utf8'));
  assert.equal(draft.audience, 'driver');
  assert.equal(draft.status, 'draft');
  assert.equal(topics.size, 12);
  assert.equal(draft.topics.length, topics.size);
  assert.deepEqual(new Set(draft.topics.map(row => row.id)), topics);
  for (const row of draft.topics) {
    for (const lang of ['es', 'en', 'pt']) {
      for (const guide of row.guides) {
        const file = new URL(`../../docs/help/conductor/${guide}.${lang}.md`, import.meta.url);
        assert.ok(readFileSync(file, 'utf8').trim(), guide);
      }
      assert.ok(!cases.some(c => c.question === row[lang].question), row.id);
    }
  }
});

test('never return answers for a partial, misdirected or ambiguous draft', async () => {
  const { review } = await import('./driver-faq-review.mjs');
  for (const damage of [
    d => { d.status = 'active'; },
    d => { d.audience = 'passenger'; },
    d => { d.topics.pop(); },
    d => { d.topics[1].id = d.topics[0].id; },
    d => { d.topics[0].active = true; },
    d => { d.topics[0].guides = []; },
    d => { delete d.topics[0].pt; },
    d => { d.topics[0].en.answer = ' '; },
    d => { d.topics[1].es.alternate = d.topics[0].es.question.toUpperCase(); },
  ]) {
    const draft = JSON.parse(readFileSync(source, 'utf8'));
    damage(draft);
    assert.throws(() => review(draft, 'es'), /Invalid/);
  }
});

for (const [lang, query, topic] of [
  ['es', '  CAMBIAR DE VEHICULO  ', 'vehicles'],
  ['en', 'TOP UP', 'topup'],
  ['pt', 'notificacoes', 'notifications'],
]) {
  test(`${lang} review supports accent-insensitive lookup and keeps unresolved questions visible`, () => {
    const report = run(lang, query);
    assert.equal(report.status, 0, report.stderr);
    const { status, audience, items } = JSON.parse(report.stdout);
    assert.equal(status, 'draft');
    assert.equal(audience, 'driver');
    const row = items.find(item => item.id === topic);
    assert.ok(row.answer && row.review && row.guides.length);
    assert.equal(items.length, 1);
    assert.equal(JSON.parse(run(lang).stdout).items.length, 12);
  });
}

test('unmatched search is empty and unsupported languages never silently fall back', () => {
  assert.deepEqual(JSON.parse(run('es', 'zzz-no-match').stdout).items, []);
  for (const args of [[], ['fr'], ['pt', 'a', 'b']]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
});

test('directions use actual driver screen labels in every language', async () => {
  const { review } = await import('./driver-faq-review.mjs');
  const draft = JSON.parse(readFileSync(source, 'utf8'));
  for (const lang of ['es', 'en', 'pt']) {
    const file = new URL(`../../packages/i18n/src/locales/${lang}/driver.json`, import.meta.url);
    const { home, vehicles, onboarding, profile } = JSON.parse(readFileSync(file, 'utf8'));
    const { items } = review(draft, lang);
    for (const [topic, ...labels] of [
      ['approval', onboarding.contact_support],
      ['documents', onboarding.resubmit_docs, onboarding.contact_support],
      ['dispatch', home.go_online],
      ['vehicles', vehicles.title, vehicles.choose],
      ['deliveries', vehicles.title, vehicles.cargo, profile.cargo_save],
    ]) {
      const { answer } = items.find(item => item.id === topic);
      for (const label of labels) assert.ok(label && answer.includes(label), `${lang} ${topic}: ${label}`);
    }
  }
});
