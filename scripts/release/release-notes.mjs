// Release notes for the stores: one text per app, used as es-419 in Google Play
// and es-ES in the App Store. Play allows 500 characters; the App Store more.
//
// CLI: node scripts/release/release-notes.mjs client driver
// Exits 1 and prints every problem when a file is missing, empty or too long.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLAY_NOTES_MAX = 500;
export const APPS = ['client', 'driver'];

export function notesPath(app) {
  return `apps/${app}/store-metadata/es/release-notes.txt`;
}

export function normalizeNotes(raw) {
  return raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
}

export function checkNotes(raw) {
  const text = normalizeNotes(raw);
  const length = [...text].length;
  const problems = [];
  if (!text) problems.push('empty');
  if (length > PLAY_NOTES_MAX) {
    problems.push(`${length} characters; Google Play allows ${PLAY_NOTES_MAX}`);
  }
  return { text, length, problems };
}

export function readNotes(app, root = '.') {
  const path = `${root}/${notesPath(app)}`;
  if (!existsSync(path)) return { text: '', length: 0, problems: [`missing file ${notesPath(app)}`] };
  return checkNotes(readFileSync(path, 'utf8'));
}

function main(argv) {
  const apps = argv.length ? argv : APPS;
  let failed = false;
  for (const app of apps) {
    if (!APPS.includes(app)) {
      console.error(`unknown app ${app}`);
      failed = true;
      continue;
    }
    const { length, problems } = readNotes(app);
    if (problems.length) {
      failed = true;
      for (const p of problems) console.error(`${notesPath(app)}: ${p}`);
    } else {
      console.log(`${notesPath(app)}: ok (${length} characters)`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
