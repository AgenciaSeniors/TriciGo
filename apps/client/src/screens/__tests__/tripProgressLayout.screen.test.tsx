import { expect, it } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { TripProgressBar } from '@tricigo/ui/TripProgressBar';

const trip = { progressPercent: 35, distanceRemainingKm: '12.3', arrivalTime: null };

it.each(['es', 'en', 'pt'])('allows the minutes to move below a wide distance (%s)', async lng => {
  const distance = i18n.t('ride.trip_progress_remaining', { ns: 'rider', lng, distance: trip.distanceRemainingKm });
  const minutes = i18n.t('ride.trip_progress_eta', { ns: 'rider', lng, minutes: 25 });
  await renderScreen(() => (
    <TripProgressBar {...trip} etaMinutes={25} distanceLabel={distance} etaLabel={minutes} />
  ));

  // jsdom exposes layout rules but cannot measure native glyphs. Separate
  // flex items can wrap as a pair without cutting off the minutes.
  const row = getByText(distance).parentElement!;
  expect(getByText(minutes).parentElement).toBe(row);
  expect(getComputedStyle(row).flexDirection).toBe('row');
  expect(getComputedStyle(row).flexWrap).toBe('wrap');
});

it('leaves just the distance when the time estimate is unavailable', async () => {
  await renderScreen(() => <TripProgressBar {...trip} etaMinutes={null} />);
  expect(getByText('12.3 km').parentElement?.textContent).toBe('12.3 km');
});
