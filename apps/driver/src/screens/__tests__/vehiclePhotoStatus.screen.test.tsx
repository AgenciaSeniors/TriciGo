import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, press, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { PhotoSlotRow } from '@/components/vehicle/PhotoSlotRow';
import type { PhotoSlot } from '@/components/vehicle/usePhotoSlots';

// Inspect what reaches the native button. The DOM cannot speak its value.
const native = vi.hoisted(() => ({ text: undefined as string | undefined, busy: false }));
vi.mock('react-native', async (original) => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Pressable: (props: import('react-native').PressableProps) => {
      native.text = props.accessibilityValue?.text;
      native.busy = !!props.accessibilityState?.busy;
      return <rn.Pressable {...props} />;
    },
  };
});

const empty: PhotoSlot = { uri: null, documentId: null, uploaded: false, uploading: false, error: null };
const selected = { ...empty, uri: 'file:///synthetic.png', documentId: 'synthetic' };
const label = 'Vehicle photo';
const text = (key: string) => i18n.t(key, { ns: 'driver' });

it.each(['es', 'en', 'pt'])('distinguishes failure, retry and confirmation in %s', async (lang) => {
  await i18n.changeLanguage(lang);
  const error = i18n.t('errors.generic', { ns: 'common' });
  const choose = vi.fn();
  let update!: (next: PhotoSlot) => void;
  function Row() {
    const [slot, setSlot] = useState<PhotoSlot>({ ...selected, error });
    update = setSlot;
    return <PhotoSlotRow label={label} icon="car" slot={slot} onPress={choose} />;
  }
  await renderScreen(Row);
  const button = () => getButton(label);
  const indicator = () => button().querySelector('[data-icon]')?.getAttribute('data-icon');
  expect(queryAllByText(error)).toHaveLength(1);
  expect.soft(indicator()).toBe('Ionicons:alert-circle');
  expect.soft(native.text).toBe(error);
  await press(button());
  expect(choose).toHaveBeenCalledTimes(1);

  await act(async () => { update({ ...selected, uploading: true }); });
  expect(queryAllByText(error)).toHaveLength(0);
  expect.soft(indicator()).toBe('Ionicons:cloud-upload-outline');
  expect.soft(native.busy).toBe(true);
  expect.soft(native.text).toBe(text('trip.uploading'));

  await act(async () => { update({ ...selected, uploaded: true }); });
  expect(indicator()).toBe('Ionicons:checkmark-circle');
  expect(native.busy).toBe(false);
  expect.soft(native.text).toBe(text('profile.photo_uploaded'));

  await act(async () => { update(selected); });
  expect.soft(indicator()).toBe('Ionicons:create-outline');
  expect.soft(native.text).toBe(text('profile.change_photo_label'));
});

const emptySlots = ['es', 'en', 'pt'].flatMap((lang) => [true, false].map((optional) => ({ lang, optional })));
it.each(emptySlots)('describes an empty slot in $lang (optional = $optional)', async ({ lang, optional }) => {
  await i18n.changeLanguage(lang);
  await renderScreen(() => (
    <PhotoSlotRow label={label} icon="car" slot={empty} optional={optional} onPress={vi.fn()} />
  ));
  const expected = text(optional ? 'vehicles.doc_optional' : 'profile.photo_required');
  expect(queryAllByText(expected)).toHaveLength(1);
  expect(native.text).toBe(expected);
  expect(native.busy).toBe(false);
});
