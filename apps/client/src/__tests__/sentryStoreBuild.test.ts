// Store builds upload their JS source maps to Sentry: see tools/vitest/sentry-store-build.ts.
import { resolve } from 'node:path';
import { sentryStoreBuildSuite } from '../../../../tools/vitest/sentry-store-build';

sentryStoreBuildSuite(resolve(__dirname, '../..'));
