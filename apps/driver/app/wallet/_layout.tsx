import { Stack } from 'expo-router';
import { cubanDark } from '@tricigo/theme';

export default function WalletLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: cubanDark.bg.paper },
        animation: 'slide_from_right',
      }}
    />
  );
}
