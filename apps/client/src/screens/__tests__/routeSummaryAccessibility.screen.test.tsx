import { act, useState } from 'react';
import { expect, it } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { RouteSummary } from '@tricigo/ui/RouteSummary';

it.each(['es', 'en', 'pt'])('names the endpoints, their notes and each stop in route order (%s)', async lng => {
  const t = (key: string, n?: number) => i18n.t('ride.' + key, { ns: 'rider', lng, n });
  const pickup = t('pickup');
  const dropoff = t('dropoff');
  const first = t('stop_n', 1);
  const second = t('stop_n', 2);
  const { container } = await renderScreen(() => (
    <RouteSummary
      pickupAddress="Plaza" pickupLabel={pickup} pickupNote="A-12"
      waypoints={[{ label: first, address: 'Parque' }, { label: second, address: 'Hotel' }]}
      dropoffAddress="Plaza" dropoffLabel={dropoff} dropoffNote="B-16"
    />
  ));
  const summary = container.querySelector('[aria-label]');
  expect(summary?.textContent).toContain('A-12');
  expect(summary?.textContent).toContain('B-16');
  expect(summary?.getAttribute('aria-label')).toBe(
    `${pickup}, Plaza, A-12 → ${first}, Parque → ${second}, Hotel → ${dropoff}, Plaza, B-16`,
  );
});

it('drops the old note and stop when the rider changes the route', async () => {
  let change!: () => void;
  function Review() {
    const [updated, setUpdated] = useState(false);
    change = () => setUpdated(true);
    return (
      <RouteSummary
        pickupAddress="A" pickupNote={updated ? null : 'A-1'}
        waypoints={updated ? [] : [{ address: 'B' }]}
        dropoffAddress={updated ? 'D' : 'C'} dropoffNote={updated ? 'D-2' : ''}
      />
    );
  }
  const { container } = await renderScreen(Review);
  const name = () => container.querySelector('[aria-label]')?.getAttribute('aria-label');
  expect(name()).toBe('A, A-1 → B → C');
  await act(async () => change());
  expect(name()).toBe('A → D, D-2');
});

it('omits titles hidden in compact history rows', async () => {
  const { container } = await renderScreen(() => (
    <RouteSummary compact pickupAddress="A" pickupLabel="Start" dropoffAddress="B" dropoffLabel="End" />
  ));
  expect(container.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe('A → B');
});
