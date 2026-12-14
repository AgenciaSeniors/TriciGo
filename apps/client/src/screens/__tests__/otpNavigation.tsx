import React, { act, type ComponentType, type ReactNode } from 'react';
import { Text } from 'react-native';
import {
  BaseNavigationContainer,
  CommonActions,
  createNavigationContainerRef,
  createNavigatorFactory,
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
