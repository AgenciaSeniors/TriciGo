#!/usr/bin/env node
// The pair of keys that send-push signs the notices to browsers with (TG-18).
//
//   node scripts/web-push/generate-vapid-keys.mjs <file>
//
// Writes them to a new file that only you can read, in the format of `supabase secrets set --env-file`,
// and never to the screen. What to do with it, and when: docs/runbooks/web-push.md. Needs nothing installed.
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function newVapidKeys() {
  const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  return { VAPID_PUBLIC_KEY: point.toString('base64url'), VAPID_PRIVATE_KEY: d };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/web-push/generate-vapid-keys.mjs <file>');
    process.exit(2);
  }
  const text = Object.entries(newVapidKeys()).map(([name, value]) => `${name}=${value}\n`).join('');
  // 'wx': a file that is already there stays as it is.
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  console.log(`Written to ${file}: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. Load them, then delete the file.`);
}
