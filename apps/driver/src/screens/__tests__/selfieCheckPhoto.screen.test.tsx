// The driver's selfie check (src/hooks/useSelfieCheck.ts): a camera photo the picker cannot read.
//
// Sentry keeps what goes to the console as breadcrumbs, and on Android the picker's message names
// the file. The hook may log only the error's code (cross-review of PR 1348, TG53-05).
import { beforeEach, expect, it, vi } from 'vitest';
import { Pressable, Text } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useDriverStore } from '@/stores/driver.store';
import { useSelfieCheck } from '@/hooks/useSelfieCheck';

const LABEL = '[SelfieCheck] Error:';

function SelfieButton() {
  const { submitSelfie } = useSelfieCheck();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Selfie" onPress={() => void submitSelfie()}>
      <Text>Selfie</Text>
    </Pressable>
  );
}

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useDriverStore.setState({ profile: { id: 'profile-1' } as never });
});

it('logs the code of a camera error, not the path of the file', async () => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(ImagePicker.launchCameraAsync).mockImplementationOnce(() =>
    Promise.reject(
      Object.assign(new Error("Failed to read a file 'file:///cache/selfie-ana.jpg"), { code: 'ERR_FAILED_TO_READ_FILE' }),
    ),
  );
  await renderScreen(SelfieButton);

  await press(getButton('Selfie'));

  await waitFor(() => expect(log.mock.calls.some((c) => c[0] === LABEL)).toBe(true), 2000);
  const calls = log.mock.calls.filter((c) => c[0] === LABEL);
  log.mockRestore();
  expect(calls).toEqual([[LABEL, 'ERR_FAILED_TO_READ_FILE']]);
});
