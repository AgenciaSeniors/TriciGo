import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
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
  expect(screenText()).not.toContain('Sin datos disponibles');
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
    let rejectOlder!: (reason: Error) => void;
    const pending = new Promise<Summary>((_, reject) => { rejectOlder = reject; });
    read.mockReturnValueOnce(pending).mockResolvedValue(recent);
    await returnToSummary();
    await returnToSummary();
    expectRecentSummary();
    await act(async () => { rejectOlder(unavailable); });
    expectRecentSummary();
  });
});
