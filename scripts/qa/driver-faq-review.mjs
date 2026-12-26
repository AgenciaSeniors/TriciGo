// Local editorial preview only. Never publish draft answers or feed the rubric to a model.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { cases } from './driver-assistant-cases.mjs';

const locales = ['es', 'en', 'pt'];
const catalog = new URL('../../docs/qa/tg38-driver-faqs.json', import.meta.url);
const topics = new Set(cases.filter(row => row.id.startsWith('faq-')).map(row => row.id.split('-')[1]));

function requireValid(condition, field) {
  if (!condition) throw new Error(`Invalid driver FAQ draft: ${field}`);
}

function fields(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const hasText = value => typeof value === 'string' && value.trim().length > 0;
const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');

// Check all languages before filtering. A search must not hide a missing translation.
export function review(draft, locale, query = '') {
  requireValid(locales.includes(locale), 'language');
  requireValid(fields(draft, ['audience', 'status', 'topics'])
    && draft.audience === 'driver' && draft.status === 'draft', 'scope');
  requireValid(Array.isArray(draft.topics) && draft.topics.length === topics.size, 'topic count');
  const remaining = new Set(topics);
  const labels = new Set();
  const needle = fold(query);
  const items = [];
  for (const row of draft.topics) {
    requireValid(fields(row, ['id', 'guides', 'review', ...locales]) && remaining.delete(row.id), 'topic');
    requireValid(hasText(row.review), row.id);
    requireValid(Array.isArray(row.guides) && row.guides.length > 0
      && row.guides.every(guide => typeof guide === 'string' && /^[a-z-]+\/[a-z-]+$/.test(guide)), row.id);
    for (const lang of locales) {
      const entry = row[lang];
      requireValid(fields(entry, ['question', 'alternate', 'answer'])
        && Object.values(entry).every(hasText), `${row.id}.${lang}`);
      for (const text of [entry.question, entry.alternate]) {
        const key = lang + '/' + fold(text);
        requireValid(!labels.has(key), `${row.id}.${lang} label`);
        labels.add(key);
      }
    }
    const entry = row[locale];
    if (Object.values(entry).some(value => fold(value).includes(needle))) {
      const guides = row.guides.map(guide => `docs/help/conductor/${guide}.${locale}.md`);
      items.push({ id: row.id, ...entry, guides, review: row.review });
    }
  }
  return { status: draft.status, audience: draft.audience, locale, items };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , locale, query, ...extra] = process.argv;
    if (!locales.includes(locale) || extra.length) {
      throw new Error('Usage: node scripts/qa/driver-faq-review.mjs <es|en|pt> [search]');
    }
    console.log(JSON.stringify(review(JSON.parse(readFileSync(catalog, 'utf8')), locale, query), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
