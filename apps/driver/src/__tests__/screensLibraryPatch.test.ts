import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const library = dirname(createRequire(import.meta.url).resolve('react-native-screens/package.json'));
const source = (file: string) => readFileSync(join(library, file), 'utf8');

describe('the library that opens the screens on Android (TG-502)', () => {
  it('makes its listener once, whichever thread asks first', () => {
    // In 4.23.0 two threads could each make one while the app opened. React Native was left with the
    // pointer of one and the owner of the other, and the app closed in `pullTransaction`. It is C++,
    // so this only reads that `patches/react-native-screens@4.23.0.patch` is in what gets compiled.
    // A version from 4.28.0 on has the fix (software-mansion/react-native-screens#4413): then the
    // patch goes, and this test with it.
    const proxy = source('android/src/main/cpp/NativeProxy.cpp');
    expect(proxy).toMatch(/static const auto listener = std::make_shared<RNSScreenRemovalListener>\(\);/);
    expect(proxy).not.toContain('screenRemovalListener_');
    expect(source('cpp/RNSScreenRemovalListener.h')).toContain('mutable std::mutex listenerMutex_;');
  });
});
