#!/usr/bin/env node
// Local help inventory. See docs/features/README.md for the format and rollout.
import { lstatSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { git, listTree, mergeBase, readBlobs } from './lib/git-read.mjs';
import { findVoseo } from '../packages/utils/src/__tests__/tuteo.mjs';

const REGISTRY = 'docs/features/registry.json';
const PENDING = 'docs/features/pending.json';
// Written by packages/utils/src/__tests__/helpGuides.test.ts. It is a list, not a guide.
const INDEX = 'docs/help/README.md';
const AUDIENCE = /^(pasajero|conductor|panel\/(admin|operador|marketing))$/;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nonempty = (value) => typeof value === 'string' && value.trim() !== '';
const strings = (value) => Array.isArray(value) && value.every(nonempty);
const read = (file) => readFileSync(file, 'utf8');

function isScreen(file) {
  if (/^apps\/(web|admin)\/src\/app\//.test(file)) {
    return !file.includes('/_') && /\/page\.[jt]sx?$/.test(file);
  }
  if (!/^apps\/(client|driver)\/app\/.+\.[jt]sx?$/.test(file)) return false;
  return !/(?:\/(?:_layout|\+html|\+native-intent|\+middleware)|\+api|\.d)(?:\.(?:ios|android|native|web))?\.[jt]sx?$/.test(file);
}

// On the first rollout only, the base has no inventory. Limit debt to screens
// that already existed then. After that, compare the actual feature/screen pairs.
function baseline(base) {
  const before = readBlobs(base, [REGISTRY, PENDING]);
  if (!before.size) {
    const existing = new Set(listTree(base, 'apps').filter(isScreen));
    return { previousFeatures: {}, allowedPending: (_, screen) => existing.has(screen) };
  }
  const { features } = JSON.parse(before.get(REGISTRY));
  const pending = new Set(JSON.parse(before.get(PENDING)));
  return {
    previousFeatures: features,
    allowedPending: (id, screen) => pending.has(id) && features[id].screens.includes(screen),
  };
}

function checkArticle(file, features, screens, errors) {
  const match = /^---\r?\n([\s\S]+?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(read(file));
  if (!match) return void errors.push(`${file}: missing JSON header`);
  let header;
  try {
    header = JSON.parse(match[1]);
  } catch {
    return void errors.push(`${file}: invalid JSON header`);
  }
  const { audience, title, date, features: ids, screens: refs = [] } = header ?? {};
  const day = new Date(date);
  if (!nonempty(title) || !nonempty(date) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+day) ||
      day.toISOString().slice(0, 10) !== date || !strings(ids) || !ids.length || !strings(refs)) {
    return void errors.push(`${file}: invalid header (title, date, features or screens)`);
  }
  if (!nonempty(audience) || !AUDIENCE.test(audience) || !file.startsWith(`docs/help/${audience}/`)) {
    errors.push(`${file}: wrong audience`);
  }
  if (!nonempty(match[2])) errors.push(`${file}: empty article`);
  if (file.endsWith('.es.md')) {
    const hits = findVoseo(`${title}\n${match[2]}`);
    if (hits.length) errors.push(`${file}: use tuteo instead of ${hits.join(', ')}`);
  }
  for (const screen of refs) {
    if (!screens.has(screen)) errors.push(`${file}: unknown screen ${screen}`);
  }
  for (const id of ids) {
    if (!Object.hasOwn(features, id)) errors.push(`${file}: unknown feature ${id}`);
    else if (articlePath(features[id], audience) !== file.replace(/\.(en|pt)\.md$/, '.es.md')) {
      errors.push(`${file}: article not registered for ${id} / ${audience}`);
    }
  }
  return ids;
}

function articlePath(feature, audience) {
  return `docs/help/${audience}/${feature.articles[audience]}.es.md`;
}

function main() {
  const { values } = parseArgs({ options: { base: { type: 'string', default: 'origin/master' } } });
  if (!values.base || values.base.startsWith('-')) throw new Error('Expected a Git ref for --base');
  const base = mergeBase(values.base, 'HEAD');
  const { previousFeatures, allowedPending } = baseline(base);
  const previousDocs = new Set(listTree(base, 'docs'));
  const files = new Set(git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'apps', 'docs/features', 'docs/help'])
    .split('\0').filter((f) => (isScreen(f) || f.startsWith('docs/')) && lstatSync(f, { throwIfNoEntry: false })?.isFile()));
  const screens = new Set([...files].filter(isScreen));
  const { features, exceptions } = JSON.parse(read(REGISTRY));
  const pending = JSON.parse(read(PENDING));
  const errors = [];
  const translations = new Set();
  const covered = new Set();
  const articles = new Map();
  if (!strings(pending) || new Set(pending).size !== pending.length) {
    throw new Error(`${PENDING}: expected unique feature IDs`);
  }
  for (const id of pending) {
    if (!Object.hasOwn(features, id)) errors.push(`${PENDING}: unknown feature ${id}`);
  }
  for (const file of files) {
    if (file.startsWith('docs/help/') && file.endsWith('.md') && file !== INDEX) {
      if (!/\.(es|en|pt)\.md$/.test(file)) errors.push(`${file}: expected .es.md, .en.md or .pt.md`);
      const spanish = file.replace(/\.(en|pt)\.md$/, '.es.md');
      if (!files.has(spanish)) errors.push(`${file}: no Spanish source`);
      articles.set(file, checkArticle(file, features, screens, errors));
    }
  }
  for (const [screen, reason] of Object.entries(exceptions)) {
    if (!nonempty(reason)) errors.push(`${screen}: missing exception reason`);
    if (!screens.has(screen)) errors.push(`unknown screen in exceptions: ${screen}`);
    covered.add(screen);
  }

  for (const [id, feature] of Object.entries(features)) {
    const { state, flags, screens: routes, articles: links } = feature;
    if (!slug.test(id) || !['on', 'off', 'flag'].includes(state) || !strings(flags) ||
        (state === 'flag' && !flags.length) || !strings(routes) || !routes.length || !links || !Object.keys(links).length) {
      errors.push(`${id}: invalid feature (state, flags, screens or articles)`);
      continue;
    }
    const deferred = pending.includes(id);
    const previous = Object.hasOwn(previousFeatures, id) ? previousFeatures[id] : undefined;
    const audiences = Object.keys(links);
    for (const screen of routes) {
      if (!screens.has(screen)) errors.push(`${id}: unknown screen ${screen}`);
      if (Object.hasOwn(exceptions, screen)) errors.push(`${screen}: both registered and exempt`);
      if (deferred && !allowedPending(id, screen)) errors.push(`${id}: new pending coverage for ${screen}`);
      const app = screen.split('/')[1];
      if (app === 'client' && !links.pasajero) errors.push(`${id}: missing pasajero article`);
      if (app === 'driver' && !links.conductor) errors.push(`${id}: missing conductor article`);
      if (app === 'admin' && !audiences.some((a) => a.startsWith('panel/'))) errors.push(`${id}: missing panel role`);
      covered.add(screen);
    }

    const technical = `docs/features/${id}.md`;
    const missing = [];
    if (!files.has(technical)) missing.push(technical);
    else if (!nonempty(read(technical))) errors.push(`${technical}: empty technical notes`);
    for (const [audience, path] of Object.entries(links)) {
      if (!AUDIENCE.test(audience) || !nonempty(path) || path.split('/').length !== 2 ||
          !path.split('/').every((s) => slug.test(s))) {
        errors.push(`${id}: invalid audience or article path ${audience}/${path}`);
        continue;
      }
      const spanish = articlePath(feature, audience);
      if (!articles.has(spanish)) {
        // Only gaps already declared at the baseline can stay pending.
        if (deferred && previous && !Object.hasOwn(previous.articles, audience)) {
          errors.push(`${id}: new audience requires ${spanish}`);
        }
        missing.push(spanish);
        continue;
      }
      if (!articles.get(spanish)?.includes(id)) errors.push(`${spanish}: header must include ${id}`);
      for (const lang of ['en', 'pt']) {
        const path = spanish.replace(/\.es\.md$/, `.${lang}.md`);
        if (!articles.has(path)) translations.add(path);
        else if (!articles.get(path)?.includes(id)) errors.push(`${path}: header must include ${id}`);
      }
    }
    if (deferred) {
      // Check old paths as well: a slug change must carry over existing copy.
      if (previousDocs.has(technical) && !files.has(technical)) errors.push(`${id}: removed ${technical}`);
      for (const audience of Object.keys(previous?.articles ?? {})) {
        const oldPath = articlePath(previous, audience);
        if (previousDocs.has(oldPath) && !articles.has(articlePath(feature, audience))) {
          errors.push(`${id}: removed ${oldPath} from pending feature`);
        }
      }
    } else {
      for (const path of missing) errors.push(`${id}: missing ${path}`);
    }
    if (deferred && !missing.length) errors.push(`${id}: documented, remove from ${PENDING}`);
  }
  for (const screen of screens) {
    if (!covered.has(screen)) errors.push(`unregistered screen: ${screen}`);
  }

  console.log(`${screens.size} screens, ${Object.keys(features).length} features, ${pending.length} pending, ${Object.keys(exceptions).length} exceptions`);
  for (const path of translations) console.log(`Optional translation: ${path}`);
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error('Cannot check help coverage:', error.message);
  process.exitCode = 2;
}
