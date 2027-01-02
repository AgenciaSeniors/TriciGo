// The store build runs R8 with our keep rules: see tools/vitest/android-release-build.ts.
import { resolve } from 'node:path';
import { androidReleaseBuildSuite } from '../../../../tools/vitest/android-release-build';

androidReleaseBuildSuite(resolve(__dirname, '../..'));
