// Screen tests — stand-in for nativewind. className styles are not applied in
// a test; the components only read the color scheme from here.
export function useColorScheme() {
  return { colorScheme: 'light' as const, setColorScheme: () => undefined, toggleColorScheme: () => undefined };
}

export function cssInterop<T>(component: T): T {
  return component;
}

export const remapProps = cssInterop;

export const vars = (v: Record<string, string>) => v;
