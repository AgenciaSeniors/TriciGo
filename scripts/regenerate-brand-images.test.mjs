import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('../', import.meta.url));
const client = 'apps/client/assets/coins';
const driver = 'apps/driver/assets/coins';
const web = 'apps/web/public/images/coins';
const script = 'scripts/regenerate-brand-images.js';
const sizes = { small: 24, logo: 120, stack: 80 };

function png(width, channel, channels = 4) {
  const background = { r: 0, g: 0, b: 0, [channel]: 255, alpha: 0.5 };
  return sharp({ create: { width, height: width, channels, background } })
    .png()
    .toBuffer();
}

async function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'brand-images-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const path of ['scripts', client, driver, web])
    mkdirSync(join(dir, path), { recursive: true });
  copyFileSync(join(root, script), join(dir, script));
  const originals = {
    small: await png(72, 'r'),
    logo: await png(360, 'g'),
    stack: await png(240, 'b'),
  };
  for (const [name, data] of Object.entries(originals)) {
    writeFileSync(join(dir, client, `tricoin-${name}@3x.png`), data);
  }
  const run = (...args) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: dir,
      env: { ...process.env, NODE_PATH: join(root, 'node_modules') },
      encoding: 'utf8',
    });
  return { dir, originals, run };
}

test('coin-only mode keeps three masters and exports identical copies at each density', async (t) => {
  const { dir, originals, run } = await sandbox(t);
  const first = run('--only=coins');
  assert.equal(first.status, 0, first.stderr);
  const outputs = new Map();
  for (const [name, base] of Object.entries(sizes)) {
    for (const scale of [1, 2, 3]) {
      const file = `tricoin-${name}${scale === 1 ? '' : '@' + scale + 'x'}.png`;
      const data = readFileSync(join(dir, client, file));
      assert.deepEqual(readFileSync(join(dir, driver, file)), data);
      if (scale === 3) assert.deepEqual(data, originals[name]);
      const { data: pixels, info } = await sharp(data).raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([info.width, info.height, info.channels], [base * scale, base * scale, 4]);
      const channel = ['small', 'logo', 'stack'].indexOf(name);
      assert.ok(pixels[channel] >= 250 && pixels[3] === 128, file);
      outputs.set(file, data);
    }
  }
  assert.deepEqual(
    readFileSync(join(dir, web, 'tricoin-small.png')),
    outputs.get('tricoin-small@2x.png'),
  );
  assert.deepEqual(
    [client, driver, web].map((path) => readdirSync(join(dir, path)).length),
    [9, 9, 1],
  );
  const again = run('--only=coins');
  assert.equal(again.status, 0, again.stderr);
  for (const [file, data] of outputs) assert.deepEqual(readFileSync(join(dir, client, file)), data);
});

for (const error of ['wrong size', 'opaque RGB', 'corrupt', 'missing']) {
  test(`rejects ${error} stack master before replacing any coin`, async (t) => {
    const { dir, run } = await sandbox(t);
    const stack = join(dir, client, 'tricoin-stack@3x.png');
    if (error === 'wrong size') writeFileSync(stack, await png(239, 'b'));
    if (error === 'opaque RGB') writeFileSync(stack, await png(240, 'b', 3));
    if (error === 'corrupt') writeFileSync(stack, readFileSync(stack).subarray(0, 64));
    if (error === 'missing') rmSync(stack);
    const old = join(dir, client, 'tricoin-small.png');
    writeFileSync(old, 'unchanged');
    const result = run('--only=coins');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /tricoin-stack@3x\.png/);
    assert.equal(readFileSync(old, 'utf8'), 'unchanged');
    assert.deepEqual(readdirSync(join(dir, driver)), []);
    assert.deepEqual(readdirSync(join(dir, web)), []);
  });
}

test('invalid selectors cannot fall through to a full brand refresh', async (t) => {
  const { run } = await sandbox(t);
  for (const args of [['--only=coin'], ['--only=coins', '--only=wordmarks']]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage:/);
    assert.equal(result.stdout, '');
  }
});

test('ordinary run keeps the small original and wordmark mode skips the coins', async (t) => {
  const { dir, originals, run } = await sandbox(t);
  // Rehearse both existing entry points with copies of the other brand assets.
  for (const folder of ['apps/client/assets', 'apps/driver/assets', 'apps/web/public']) {
    cpSync(join(root, folder), join(dir, folder), {
      recursive: true,
      filter: (path) => !path.endsWith('coins'),
    });
  }
  mkdirSync(join(dir, 'apps/admin/public'), { recursive: true });
  const wordmarks = run('--only=wordmarks');
  assert.equal(wordmarks.status, 0, wordmarks.stderr);
  assert.deepEqual(readdirSync(join(dir, driver)), []);
  const full = run();
  assert.equal(full.status, 0, full.stderr);
  assert.deepEqual(readFileSync(join(dir, client, 'tricoin-small@3x.png')), originals.small);
  assert.deepEqual(readFileSync(join(dir, driver, 'tricoin-small@3x.png')), originals.small);
  assert.equal(readdirSync(join(dir, driver)).length, 3);
});

test('shipped coins stay centered with transparent corners and within the previous size budget', async () => {
  let bytes = 0;
  for (const [name, size] of Object.entries(sizes)) {
    for (const scale of [1, 2, 3]) {
      const file = `tricoin-${name}${scale === 1 ? '' : '@' + scale + 'x'}.png`;
      const data = readFileSync(join(root, client, file));
      bytes += data.length;
      assert.deepEqual(data, readFileSync(join(root, driver, file)));
      if (name === 'small' && scale === 2) {
        assert.deepEqual(data, readFileSync(join(root, web, 'tricoin-small.png')));
      }
      const { data: alpha, info } = await sharp(data)
        .extractChannel('alpha')
        .raw()
        .toBuffer({ resolveWithObject: true });
      const width = size * scale;
      assert.deepEqual([info.width, info.height], [width, width], file);
      for (const i of [0, width - 1, width * (width - 1), width * width - 1])
        assert.equal(alpha[i], 0);
      const { info: bounds } = await sharp(data)
        .trim({ background: '#00000000', threshold: 32 })
        .toBuffer({ resolveWithObject: true });
      const centerX = -bounds.trimOffsetLeft + bounds.width / 2;
      const centerY = -bounds.trimOffsetTop + bounds.height / 2;
      assert.ok(Math.abs(centerX - width / 2) <= width * 0.05, file);
      assert.ok(Math.abs(centerY - width / 2) <= width * 0.05, file);
    }
  }
  // The previous nine mobile PNGs occupied 261,625 bytes per app.
  assert.ok(bytes <= 261625, `Coin assets grew to ${bytes} bytes`);
});
