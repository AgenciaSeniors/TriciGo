// Builds index.html of this folder: the template with the app's own map code inside.
//   node docs/qa/tg8-driver/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { EXPO_PUBLIC_MAPBOX_TOKEN } = JSON.parse(readFileSync(here('../../../apps/driver/eas.json'), 'utf8')).build.base.env;
const [{ output }] = [await build({
  configFile: false,
  logLevel: 'error',
  define: { MAPBOX_TOKEN: JSON.stringify(EXPO_PUBLIC_MAPBOX_TOKEN), 'process.env.NODE_ENV': '"production"', __DEV__: 'false' },
  resolve: { alias: { '@tricigo/utils': here('../../../packages/utils/src/index.ts'), '@tricigo/types': here('../../../packages/types/src/index.ts') } },
  build: { write: false, assetsInlineLimit: 1e6, lib: { entry: here('live.ts'), formats: ['iife'], name: 'sheet' } },
})].flat();
const code = output.find((file) => file.type === 'chunk').code.replaceAll('</script', '<\\/script');
writeFileSync(here('index.html'), readFileSync(here('template.html'), 'utf8').replace('/* live.ts */', () => code));
console.log(`index.html: ${Math.round(code.length / 1024)} KB of map code`);
