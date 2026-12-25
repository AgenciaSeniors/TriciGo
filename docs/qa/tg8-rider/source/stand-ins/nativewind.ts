// The theme of the sheet for the components that ask NativeWind for it.
export * from '../../../../../packages/screen-test/src/stubs/nativewind';
export const useColorScheme = () => ({
  colorScheme: document.documentElement.classList.contains('dark') ? 'dark' as const : 'light' as const,
  setColorScheme: () => undefined,
  toggleColorScheme: () => undefined,
});
