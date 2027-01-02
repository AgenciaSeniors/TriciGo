import { describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import Dispute from '../../../app/ride/dispute/[rideId]';
import LostItem from '../../../app/ride/lost-item/[rideId]';

// Keep unrelated flags enabled so that consulting the wrong key fails the test.
const flags = vi.hoisted(() => ({ disabled: '' }));
vi.mock('@tricigo/api/hooks/useFeatureFlag', () => ({
  useFeatureFlag: (key: string) => key !== flags.disabled,
}));

describe.each([
  { Screen: Dispute, flag: 'formal_disputes_enabled', topic: 'ride_issue' },
  { Screen: LostItem, flag: 'lost_and_found_enabled', topic: 'lost_item' },
])('disabled $topic deep link (R9-08)', ({ Screen, flag, topic }) => {
  it.each([
    ['es', 'Esta función todavía no está disponible.'],
    ['en', "This feature isn't available yet."],
    ['pt', 'Esta função ainda não está disponível.'],
  ])('explains the fallback in %s and keeps the ride when opening support', async (language, notice) => {
    const rideId = 'fixture-' + topic;
    flags.disabled = flag;
    setSearchParams({ rideId });
    await i18n.changeLanguage(language);
    await renderScreen(Screen);
    expect(getByText(notice)).toBeTruthy();
    expect(document.querySelector('textarea, input')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
    await press(getButton(i18n.t('ride.after_ride_support', { ns: 'rider' })));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/profile/help', params: { newTicket: topic, rideId } });
  });
});
