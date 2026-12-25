import { useWindowDimensions as windowDimensions } from '../../../../../packages/screen-test/src/react-native';
// react-native-web as in the screen tests, plus what only a browser build asks for.
export * from '../../../../../packages/screen-test/src/react-native';
export { default } from '../../../../../packages/screen-test/src/react-native';
// ?letters=2: a screen that asks for the size of the letters is told too.
const letters = Number(new URLSearchParams(location.search).get('letters') ?? 1);
export const useWindowDimensions = () => ({ ...windowDimensions(), fontScale: letters });
export const TurboModuleRegistry = { get: () => null, getEnforcing: () => ({}) };
