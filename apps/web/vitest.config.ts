import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// The web had no test runner. Component tests render pages with react-dom/client in jsdom
// (see src/__tests__/login-otp-wait.test.tsx); vitest and jsdom come from the root node_modules.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
  // Next's tsconfig keeps JSX as is ("jsx": "preserve"); Vite 8 transforms with oxc, which
  // needs the runtime spelled out here or a .tsx fails with "Unexpected JSX expression".
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
