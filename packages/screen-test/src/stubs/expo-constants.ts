// Screen tests — stand-in for expo-constants.
const Constants = {
  expoConfig: { name: 'TriciGo', version: '0.0.0', extra: {} },
  manifest: null,
  appOwnership: null,
  executionEnvironment: 'bare',
  sessionId: 'screen-test',
};
export const ExecutionEnvironment = { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' };
export default Constants;
