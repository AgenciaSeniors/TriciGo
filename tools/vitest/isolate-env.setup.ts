// Vitest setup file (setupFiles): clears the app variables a developer's shell may
// hold before each test file. See isolate-env.ts.
import { clearAppEnv } from './isolate-env';

clearAppEnv();
