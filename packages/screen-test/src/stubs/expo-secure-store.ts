// Screen tests — stand-in for expo-secure-store: an in-memory map, emptied by
// the screen-test setup before each test (clearSecureStore).
const items = new Map<string, string>();

/** Empties the store. Not part of expo-secure-store: the setup calls it. */
export function clearSecureStore(): void {
  items.clear();
}

export async function getItemAsync(key: string): Promise<string | null> {
  return items.has(key) ? items.get(key)! : null;
}
export async function setItemAsync(key: string, value: string): Promise<void> {
  items.set(key, value);
}
export async function deleteItemAsync(key: string): Promise<void> {
  items.delete(key);
}
export function getItem(key: string): string | null {
  return items.has(key) ? items.get(key)! : null;
}
export function setItem(key: string, value: string): void {
  items.set(key, value);
}
export const AFTER_FIRST_UNLOCK = 0;
export const WHEN_UNLOCKED = 1;
