import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotes, normalizeNotes, notesPath, PLAY_NOTES_MAX } from '../release-notes.mjs';

test('normalizeNotes drops the BOM, unifies line endings and trims', () => {
  assert.equal(normalizeNotes('﻿  Hola\r\n• uno\r• dos\n\n'), 'Hola\n• uno\n• dos');
});

test('checkNotes accepts a text at the Play limit', () => {
  const r = checkNotes('a'.repeat(PLAY_NOTES_MAX));
  assert.deepEqual(r.problems, []);
  assert.equal(r.length, 500);
});

test('checkNotes counts characters, not UTF-16 units or bytes', () => {
  assert.equal(checkNotes('•é😀').length, 3);
});

test('checkNotes rejects a text over 500 characters', () => {
  const r = checkNotes('a'.repeat(501));
  assert.match(r.problems.join(' '), /501 characters/);
});

test('checkNotes counts CRLF as one character', () => {
  const text = `${'a'.repeat(249)}\r\n${'b'.repeat(250)}`;
  assert.deepEqual(checkNotes(text).problems, []);
});

test('checkNotes rejects an empty or blank file', () => {
  assert.deepEqual(checkNotes(' \n\r\n').problems, ['empty']);
});

test('notesPath points at the es store metadata of each app', () => {
  assert.equal(notesPath('client'), 'apps/client/store-metadata/es/release-notes.txt');
  assert.equal(notesPath('driver'), 'apps/driver/store-metadata/es/release-notes.txt');
});
