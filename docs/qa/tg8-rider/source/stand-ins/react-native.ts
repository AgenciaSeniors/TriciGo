// react-native-web as in the screen tests, plus what only a browser build asks for.
export * from '../../../../../packages/screen-test/src/react-native';
export { default } from '../../../../../packages/screen-test/src/react-native';
export const TurboModuleRegistry = { get: () => null, getEnforcing: () => ({}) };
