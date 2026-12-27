// Builds the sheet out of the app's own files. TREE is the checkout to show: this one ("after"),
// or a worktree of the commit before the change ("before"). See README.md.
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { nativeScreenProject } from '../../../../packages/screen-test/src/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '../../../..');
const TREE = resolve(process.env.TREE ?? REPO);
const client = join(TREE, 'apps/client');
const require = createRequire(join(REPO, 'package.json'));
const standIn = (file) => join(here, 'stand-ins', file);
const token = JSON.parse(readFileSync(join(REPO, 'apps/client/eas.json'), 'utf8')).build.base.env.EXPO_PUBLIC_MAPBOX_TOKEN;

// ENTRY=live is the page a person opens; the default is what capture.mjs photographs.
const LIVE = process.env.ENTRY === 'live';

const REPLACED = {
  ...(LIVE ? { '@tricigo/i18n': standIn('i18n-es.ts') } : null),
  'react-native': standIn('react-native.ts'),
  vitest: standIn('vitest.ts'),
  '@expo/vector-icons': standIn('vector-icons.tsx'),
  '@gorhom/bottom-sheet': standIn('bottom-sheet.tsx'),
  nativewind: standIn('nativewind.ts'),
  'mapbox-gl': standIn('mapbox-gl.ts'),
  '@rnmapbox/maps': join(here, 'mapbox-native.tsx'),
  'tg8-jsx/jsx-runtime': standIn('jsx-runtime.ts'),
  'tg8-jsx/jsx-dev-runtime': standIn('jsx-runtime.ts'),
  '@/hooks/useDriverPosition': standIn('scene.ts'),
  '@/hooks/useRoutePolyline': standIn('scene.ts'),
  '@/hooks/useDriverToPickupRoute': standIn('scene.ts'),
  '@/services/mapbox.service': standIn('scene.ts'),
};

/** Workspace packages and `@/` come from TREE; everything from node_modules, from this checkout. */
function tree() {
  const real = (base) => ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx'].map((ext) => base + ext).find((f) => existsSync(f) && !/\/[^./]+$/.test(f));
  return {
    name: 'tg8-tree',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (REPLACED[source]) return REPLACED[source];
      // The screens of expo-router.
      if (source.startsWith('screen:')) return join(client, 'app', source.slice(7));
      if (source.startsWith('@/')) return real(join(client, 'src', source.slice(2)));
      const pkg = /^@tricigo\/([^/]+)(\/.*)?$/.exec(source);
      if (pkg) {
        const root = join(pkg[1] === 'screen-test' ? REPO : TREE, 'packages', pkg[1]);
        if (pkg[2]?.startsWith('/src/')) return join(root, pkg[2]);
        const { exports, main } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
        const to = exports?.[`.${pkg[2] ?? ''}`] ?? (pkg[2] ? undefined : main);
        return join(root, typeof to === 'string' ? to : to.default);
      }
      if (importer?.startsWith(TREE) && TREE !== REPO && !source.startsWith('.') && !source.startsWith('/')) {
        return this.resolve(source, importer.replace(TREE, REPO), { skipSelf: true });
      }
      return null;
    },
  };
}

/** `require('./x.png')` becomes the @3x picture itself. */
function pictures() {
  const ASSET = /\brequire\(\s*(['"])([^'"]+\.(?:png|jpe?g|gif|webp|wav|mp3|json))\1\s*\)/g;
  return {
    name: 'tg8-pictures',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (file.includes('node_modules') || !/\.[jt]sx?$/.test(file) || !code.includes('require(')) return null;
      const next = code.replace(ASSET, (whole, _q, path) => {
        const base = resolve(dirname(file), path);
        if (!/\.png$/.test(base)) return existsSync(base) && /\.(jpe?g|webp)$/.test(base) ? asset(base, 1) : '({ uri: "" })';
        for (const scale of [3, 2, 1]) {
          const at = scale === 1 ? base : base.replace(/\.png$/, `@${scale}x.png`);
          if (existsSync(at)) return asset(at, scale);
        }
        return whole;
      });
      return next === code ? null : { code: next, map: null };
    },
  };
  function asset(path, scale) {
    const kind = path.endsWith('.png') ? 'png' : 'jpeg';
    const bytes = readFileSync(path);
    const width = kind === 'png' ? bytes.readUInt32BE(16) / scale : undefined;
    const height = kind === 'png' ? bytes.readUInt32BE(20) / scale : undefined;
    return `(${JSON.stringify({ uri: `data:image/${kind};base64,${bytes.toString('base64')}`, scale, width, height })})`;
  }
}

/** The Tailwind of the app, for the classes of its screens. */
function tailwind() {
  const ID = '\0tg8-tailwind';
  return {
    name: 'tg8-tailwind',
    resolveId: (source) => (source === 'virtual:tailwind' ? ID : null),
    async load(id) {
      if (id !== ID) return null;
      const preset = require(join(TREE, 'packages/theme/tailwind-preset.js'));
      const { css } = await require('postcss')([require('tailwindcss')({
        darkMode: 'class', important: 'html', corePlugins: { preflight: false }, presets: [preset], plugins: [],
        content: ['app/**/*.tsx', 'src/**/*.tsx'].map((g) => join(client, g)).concat(join(TREE, 'packages/ui/src/**/*.tsx')),
      })]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined });
      // The phone's font size (?letters=2) reaches the classes through a variable each text sets.
      const letters = css.replace(/(font-size|line-height):\s*([\d.]+(?:rem|px))/g, '$1: calc($2 * var(--letters, 1))');
      return `export default ${JSON.stringify(letters)}`;
    },
  };
}

const { resolve: { alias } } = nativeScreenProject(join(client, 'src'));

export default defineConfig({
  root: here,
  base: './',
  plugins: [tree(), pictures(), tailwind()],
  resolve: {
    // The screen tests' stand-ins for the Expo modules, except the ones that have to be seen.
    alias: alias.filter(({ find }) => find !== '@' && !['react-native', ...Object.keys(REPLACED)].some((id) => new RegExp(find).test(id))),
    dedupe: ['react', 'react-dom'],
  },
  oxc: { jsx: { runtime: 'automatic', importSource: 'tg8-jsx' } },
  define: {
    __DEV__: 'false',
    'process.env.NODE_ENV': '"production"',
    'process.env.EXPO_PUBLIC_MAPBOX_TOKEN': JSON.stringify(token),
    'process.env.EXPO_PUBLIC_DEMO_MODE': '"false"',
    'process.env': 'globalThis.__env',
    global: 'globalThis',
  },
  build: {
    outDir: process.env.OUT ?? join(here, 'dist'),
    emptyOutDir: true,
    minify: process.env.MINIFY === 'no' ? false : 'oxc',
    assetsInlineLimit: 1e8,
    lib: { entry: join(here, LIVE ? 'live.tsx' : 'main.tsx'), formats: ['iife'], name: 'tg8', fileName: () => (LIVE ? 'live.js' : 'sheet.js') },
    rollupOptions: { external: [] },
  },
});
