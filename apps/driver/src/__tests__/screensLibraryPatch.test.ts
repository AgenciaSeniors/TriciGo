import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const library = dirname(createRequire(import.meta.url).resolve('react-native-screens/package.json'));
const source = (file: string) => readFileSync(join(library, file), 'utf8');

/** The body of one C++ function, without comments and with single spaces. */
function body(file: string, signature: string): string {
  const text = source(file).replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
  const start = text.indexOf('{', text.indexOf(signature));
  if (!text.includes(signature)) throw new Error(`${signature} is not in ${file}`);
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(start, i + 1);
  }
  throw new Error(`${signature} does not end in ${file}`);
}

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

  // Without a compiler here, each function is compared whole: none of them can lose its lock, or the
  // check of who owns the listener, and still pass.
  it('sets, clears and reads the listener under its lock, and only its owner clears it', () => {
    const listener = 'cpp/RNSScreenRemovalListener.cpp';
    const lock = 'std::lock_guard<std::mutex> lock(listenerMutex_);';
    expect(body(listener, 'RNSScreenRemovalListener::setListener(')).toBe(
      `{ ${lock} listenerFunction_ = std::move(listener); return ++currentToken_; }`,
    );
    expect(body(listener, 'RNSScreenRemovalListener::clearListener(')).toBe(
      `{ ${lock} if (token == currentToken_) { listenerFunction_ = nullptr; } }`,
    );
    const pull = body(listener, 'RNSScreenRemovalListener::pullTransaction(');
    expect(pull).toContain(
      `{ std::function<void(int)> listener; { ${lock} listener = listenerFunction_; } if (!listener) {`,
    );
    // The copy is the only read: calling the member would run it while another thread replaces it.
    expect(pull.match(/listenerFunction_/g)).toHaveLength(1);
    expect(pull).toContain('listener(mutation.oldChildShadowView.tag);');
  });

  it('installs and drops the listener one thread at a time', () => {
    const proxy = 'android/src/main/cpp/NativeProxy.cpp';
    const lock = 'std::lock_guard<std::mutex> lock(installMutex_);';
    expect(body(proxy, 'NativeProxy::nativeAddMutationsListener(')).toContain(
      `{ ${lock} removalListenerToken_ = removalListener()->setListener([javaPart = javaPart_](int tag) {`,
    );
    expect(body(proxy, 'NativeProxy::invalidateNative(')).toBe(
      `{ ${lock} removalListener()->clearListener(removalListenerToken_); javaPart_ = nullptr; }`,
    );
  });
});
