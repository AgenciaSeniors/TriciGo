import React, { act, type ComponentType, type ReactNode } from 'react';
import { Text } from 'react-native';
import {
  BaseNavigationContainer,
  CommonActions,
  createNavigationContainerRef,
  createNavigatorFactory,
  StackActions,
  StackRouter,
  useNavigationBuilder,
  type NavigationAction,
} from '@react-navigation/native';
import { flush } from '@tricigo/screen-test/dom';

const navigation = createNavigationContainerRef<{
  login: undefined;
  'verify-otp': undefined;
  '(tabs)': undefined;
}>();

function Navigator({ children }: { children: ReactNode }) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children });
  return (
    <NavigationContent>
      {descriptors[state.routes[state.index]!.key]!.render()}
    </NavigationContent>
  );
}

const Stack = createNavigatorFactory(Navigator)();
const Login = () => <Text>Login destination</Text>;
const Tabs = () => <Text>Tabs destination</Text>;

/** A real stack handles beforeRemove and re-dispatched actions, including its loop prevention. */
export function withOtpNavigation(Screen: ComponentType): ComponentType {
  return function OtpNavigationScreen() {
    return (
      <BaseNavigationContainer
        ref={navigation}
        initialState={{ index: 1, routes: [{ name: 'login' }, { name: 'verify-otp' }] }}
      >
        <Stack.Navigator>
          <Stack.Screen name="login" component={Login} />
          <Stack.Screen name="verify-otp" component={Screen} />
          <Stack.Screen name="(tabs)" component={Tabs} />
        </Stack.Navigator>
      </BaseNavigationContainer>
    );
  };
}

export async function attemptRemove(action: NavigationAction = CommonActions.goBack()) {
  await act(async () => { dispatchNavigation(action); });
  await flush();
  return navigation.getCurrentRoute()?.name;
}

/** For a deferred auth callback which already runs inside the test's timer act(). */
export function dispatchNavigation(action: NavigationAction) {
  navigation.dispatch(action);
}

// ── Nested stacks, as Expo Router builds them (TG-325) ──
// The root holds `(auth)` and `(tabs)`; `(auth)` is its own stack with login and
// verify-otp. The redirect copies app/_layout.tsx: once the store has a complete
// profile while the auth group is focused, it replaces at the ROOT with a targeted
// action, the way expo-router's global-state/routing dispatches `router.replace`.

const rootNavigation = createNavigationContainerRef<{ '(auth)': undefined; '(tabs)': undefined }>();
const AuthStack = createNavigatorFactory(Navigator)();

export interface RedirectStore {
  isAuthenticated: boolean;
  phone: string | null | undefined;
  fullName: string | null | undefined;
}

/** Records each redirect the guard issued, so a test can assert there was exactly one intent. */
export const redirectsIssued: string[] = [];

export function withNestedOtpNavigation(
  Screen: ComponentType,
  useRedirectStore: () => RedirectStore,
): ComponentType {
  function AuthGroup() {
    return (
      <AuthStack.Navigator>
        <AuthStack.Screen name="login" component={Login} />
        <AuthStack.Screen name="verify-otp" component={Screen} />
      </AuthStack.Navigator>
    );
  }

  function RedirectGuard({ focusedRoot }: { focusedRoot: string | undefined }) {
    const { isAuthenticated, phone, fullName } = useRedirectStore();
    React.useEffect(() => {
      if (!rootNavigation.isReady()) return;
      const inAuthGroup = focusedRoot === '(auth)';
      if (isAuthenticated && phone && fullName && inAuthGroup) {
        const rootState = rootNavigation.getRootState();
        redirectsIssued.push('/(tabs)');
        rootNavigation.dispatch({ ...StackActions.replace('(tabs)'), target: rootState.key });
      }
    }, [isAuthenticated, phone, fullName, focusedRoot]);
    return null;
  }

  return function NestedOtpNavigationScreen() {
    const [focusedRoot, setFocusedRoot] = React.useState<string | undefined>(undefined);
    const syncFocus = () => setFocusedRoot(rootNavigation.getRootState()?.routes[rootNavigation.getRootState().index]?.name);
    return (
      <BaseNavigationContainer
        ref={rootNavigation}
        onReady={syncFocus}
        onStateChange={syncFocus}
        initialState={{
          index: 0,
          routes: [{
            name: '(auth)',
            state: { index: 1, routes: [{ name: 'login' }, { name: 'verify-otp' }] },
          }],
        }}
      >
        <Stack.Navigator>
          <Stack.Screen name="(auth)" component={AuthGroup} />
          <Stack.Screen name="(tabs)" component={Tabs} />
        </Stack.Navigator>
        <RedirectGuard focusedRoot={focusedRoot} />
      </BaseNavigationContainer>
    );
  };
}

/** Name of the focused route in the nested tree (e.g. 'verify-otp' or '(tabs)'). */
export function focusedNestedRoute() {
  return rootNavigation.getCurrentRoute()?.name;
}

/** Dispatch an action at the nested (auth) stack, as a back gesture or header button would. */
export function dispatchNested(action: NavigationAction) {
  const root = rootNavigation.getRootState();
  const authKey = root.routes.find((r) => r.name === '(auth)')?.state?.key;
  rootNavigation.dispatch({ ...action, target: authKey });
}
