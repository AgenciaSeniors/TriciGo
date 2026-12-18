// ============================================================
// Mi desempeño (app/profile/performance.tsx): how the summary read is shown (TG-12).
// TG-267: a failed read is not a confirmed absence of data. The screen says it could not load the
// summary and offers a retry; "Sin datos disponibles" only after the service answered without one.
// TG-268: only the current profile and the newest request write the screen. An older answer that
// arrives late never replaces newer figures nor brings back the cancellations warning.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { useDriverStore } from '@/stores/driver.store';
import PerformanceScreen from '../../../app/profile/performance';

type Summary = Awaited<ReturnType<typeof driverService.getDriverStats>>;
const prior: Summary = {
  acceptanceRate: 0.72, completionRate: 0.8, cancellationRate: 0.2,
  totalRidesOffered: 25, totalRidesCompleted: 16, totalRidesCanceled: 4,
  ridesThisWeek: 2, ridesThisMonth: 6, avgResponseTimeS: 19, ratingAvg: 4.7, matchScore: 0.8,
};
const recent: Summary = {
  ...prior, acceptanceRate: 0.91, completionRate: 0.9, cancellationRate: 0.1,
  totalRidesOffered: 50, totalRidesCompleted: 36, avgResponseTimeS: 12,
};
const warning = 'Cancelaste 20% de tus viajes';
const unavailable = new Error('Simulated summary outage');
const noData = () => tr('performance.no_data', { ns: 'driver' });
const loadError = () => tr('performance.load_error', { ns: 'driver' });
const retryLabel = () => tr('performance.retry', { ns: 'driver' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  useDriverStore.setState({ profile: { id: 'driver-1' } as never });
  vi.spyOn(driverService, 'getPerformanceTrend').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

async function returnToSummary() {
  await act(async () => { refocusScreens(); });
}

function expectRecentSummary() {
  expect(screenText()).toContain('91%');
  expect(screenText()).toContain('12s');
  expect(screenText()).not.toContain(warning);
  expect(screenText()).not.toContain(noData());
  expect(screenText()).not.toContain(loadError());
}

describe('driver performance summary on return', () => {
  it('recovers after the first summary reads fail', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(unavailable);
    await renderScreen(PerformanceScreen);
    const calls = read.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    read.mockResolvedValue(recent);
    await returnToSummary();
    expect(read.mock.calls.length).toBeGreaterThan(calls);
    expectRecentSummary();
  });

  it('updates the warning and keeps confirmed values if the next refresh fails', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(prior);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(warning));
    read.mockResolvedValue(recent);
    await returnToSummary();
    expectRecentSummary();
    read.mockRejectedValue(unavailable);
    await returnToSummary();
    expectRecentSummary();
  });

  it('keeps a newer summary when the earlier refresh fails late', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(prior);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(warning));
    const older = deferred<Summary>();
    read.mockReturnValueOnce(older.promise).mockResolvedValue(recent);
    await returnToSummary();
    await returnToSummary();
    expectRecentSummary();
    await act(async () => { older.reject(unavailable); });
    expectRecentSummary();
  });
});

describe('TG-267: a failed read is not "no data"', () => {
  it('says the summary could not load and offers a retry when the first reads fail', async () => {
    vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(unavailable);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(loadError()));
    expect(screenText()).not.toContain(noData());
    expect(getButton(retryLabel())).toBeTruthy();
  });

  it('shows the error only once a delayed failure settles', async () => {
    const pending = deferred<Summary>();
    vi.spyOn(driverService, 'getDriverStats').mockReturnValue(pending.promise);
    await renderScreen(PerformanceScreen);
    expect(screenText()).not.toContain(loadError());
    expect(screenText()).not.toContain(noData());
    await act(async () => { pending.reject(unavailable); });
    expect(screenText()).toContain(loadError());
    expect(screenText()).not.toContain(noData());
  });

  it('loads the summary when the driver taps retry', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(unavailable);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(loadError()));
    const calls = read.mock.calls.length;
    read.mockResolvedValue(recent);
    await press(getButton(retryLabel()));
    expect(read.mock.calls.length).toBe(calls + 1);
    await waitFor(() => expect(screenText()).toContain('91%'));
    expectRecentSummary();
  });

  it('keeps the error when the retry fails too', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(unavailable);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(loadError()));
    await press(getButton(retryLabel()));
    expect(read).toHaveBeenCalled();
    expect(screenText()).toContain(loadError());
    expect(screenText()).not.toContain(noData());
  });

  it('says "no data" only after the service answered without a summary', async () => {
    vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(null as never);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(noData()));
    expect(screenText()).not.toContain(loadError());
  });

  it('does not read anything without a driver profile', async () => {
    useDriverStore.setState({ profile: null as never });
    const read = vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(recent);
    await renderScreen(PerformanceScreen);
    await returnToSummary();
    expect(read).not.toHaveBeenCalled();
    expect(screenText()).toContain(tr('performance.no_profile', { ns: 'driver' }));
    expect(screenText()).not.toContain(loadError());
  });
});

describe('TG-268: only the newest read for the current profile writes the screen', () => {
  it('keeps a newer summary when the earlier refresh succeeds late', async () => {
    const read = vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(prior);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(warning));
    const older = deferred<Summary>();
    read.mockReturnValueOnce(older.promise).mockResolvedValue(recent);
    await returnToSummary();
    await returnToSummary();
    expectRecentSummary();
    await act(async () => { older.resolve(prior); });
    expectRecentSummary();
  });

  it('ignores a late failure of an earlier read once a retry loaded the summary', async () => {
    const first = deferred<Summary>();
    const read = vi.spyOn(driverService, 'getDriverStats').mockRejectedValue(unavailable);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(loadError()));
    read.mockReturnValueOnce(first.promise).mockResolvedValue(recent);
    await returnToSummary();
    await press(getButton(retryLabel()));
    await waitFor(() => expect(screenText()).toContain('91%'));
    await act(async () => { first.reject(unavailable); });
    expectRecentSummary();
  });

  it('never shows the previous profile summary after switching profiles', async () => {
    const forFirst = deferred<Summary>();
    const read = vi.spyOn(driverService, 'getDriverStats').mockImplementation((id: string) =>
      id === 'driver-1' ? forFirst.promise : Promise.resolve(recent));
    await renderScreen(PerformanceScreen);
    await act(async () => { useDriverStore.setState({ profile: { id: 'driver-2' } as never }); });
    await waitFor(() => expect(screenText()).toContain('91%'));
    expect(read).toHaveBeenCalledWith('driver-2');
    await act(async () => { forFirst.resolve(prior); });
    expectRecentSummary();
  });

  it('does not keep the previous profile figures while the new profile loads', async () => {
    const forSecond = deferred<Summary>();
    vi.spyOn(driverService, 'getDriverStats').mockImplementation((id: string) =>
      id === 'driver-1' ? Promise.resolve(prior) : forSecond.promise);
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(warning));
    await act(async () => { useDriverStore.setState({ profile: { id: 'driver-2' } as never }); });
    expect(screenText()).not.toContain(warning);
    expect(screenText()).not.toContain('72%');
    await act(async () => { forSecond.resolve(recent); });
    expectRecentSummary();
  });

  it('writes nothing after the screen unmounts', async () => {
    const pending = deferred<Summary>();
    vi.spyOn(driverService, 'getDriverStats').mockReturnValue(pending.promise);
    const errors = vi.spyOn(console, 'error');
    const screen = await renderScreen(PerformanceScreen);
    await screen.unmount();
    await act(async () => { pending.resolve(recent); });
    expect(errors).not.toHaveBeenCalled();
  });
});
