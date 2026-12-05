// Screen tests — stand-in for @react-native-async-storage/async-storage: an
// in-memory map, emptied by the screen-test setup before each test.
const items = new Map<string, string>();

const AsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    return items.has(key) ? items.get(key)! : null;
  },
  async setItem(key: string, value: string): Promise<void> {
    items.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    items.delete(key);
  },
  async multiGet(keys: string[]): Promise<[string, string | null][]> {
    return keys.map((k) => [k, items.has(k) ? items.get(k)! : null]);
  },
  async multiSet(pairs: [string, string][]): Promise<void> {
    for (const [k, v] of pairs) items.set(k, v);
  },
  async multiRemove(keys: string[]): Promise<void> {
    for (const k of keys) items.delete(k);
  },
  async getAllKeys(): Promise<string[]> {
    return [...items.keys()];
  },
  async clear(): Promise<void> {
    items.clear();
  },
};

export default AsyncStorage;
