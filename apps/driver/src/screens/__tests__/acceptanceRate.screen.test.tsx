// ============================================================
// The driver's acceptance rate (TG-494, 00857). It counts the offers they accepted, refused or let
// expire. With fewer than 5 there is no rate: a dash that says when it will appear, never 0 %, which
// reads as a driver who accepts nothing.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { driverService } from '@tricigo/api';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { PerformanceMetricsSection } from '@/components/earnings/PerformanceMetricsSection';
import { useDriverStore } from '@/stores/driver.store';
import PerformanceScreen from '../../../app/profile/performance';

type Summary = Awaited<ReturnType<typeof driverService.getDriverStats>>;
const summary = (acceptanceRate: number | null): Summary => ({
  acceptanceRate, completionRate: 0.8, cancellationRate: 0.1,
  totalRidesOffered: 13, totalRidesCompleted: 4, totalRidesCanceled: 1,
  ridesThisWeek: 2, ridesThisMonth: 3, avgResponseTimeS: 19, ratingAvg: 4.7, matchScore: 60,
});
const t = (key: string) => tr(key, { ns: 'driver' });

/** The text of the metric card with that label. */
function cardText(label: string): string {
  const el = [...document.body.querySelectorAll<HTMLElement>('div')].filter((d) => d.textContent?.startsWith(label));
  return el.at(-1)?.parentElement?.textContent ?? '';
}

describe('Mi desempeño: the acceptance card', () => {
  beforeEach(() => {
    useDriverStore.setState({ profile: { id: 'driver-1' } as never });
    vi.spyOn(driverService, 'getPerformanceTrend').mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  async function open(acceptanceRate: number | null) {
    vi.spyOn(driverService, 'getDriverStats').mockResolvedValue(summary(acceptanceRate));
    await renderScreen(PerformanceScreen);
    await waitFor(() => expect(screenText()).toContain(t('performance.acceptance_label')), 2000);
    return cardText(t('performance.acceptance_label'));
  }

  it('shows a dash with fewer than 5 counted offers, and says when the rate appears', async () => {
    const card = await open(null);
    expect(card).toContain('—');
    expect(card).toContain(t('performance.acceptance_none_hint'));
    expect(card).not.toContain('%');
  });

  it('shows a real 0 % as 0 %', async () => {
    const card = await open(0);
    expect(card).toContain('0%');
    expect(card).not.toContain('—');
  });

  it('says that the offers another driver took do not count', async () => {
    const card = await open(0.429);
    expect(card).toContain('43%');
    expect(card).toContain(t('performance.acceptance_hint'));
  });
});

describe('Ganancias: the acceptance card', () => {
  const card = () => document.body.querySelector(`[aria-label^="${t('earnings.acceptance_rate')}:"]`);

  it('shows a dash, also to the screen reader, with no rate', async () => {
    await renderScreen(() => <PerformanceMetricsSection stats={summary(null)} />);
    expect(card()?.getAttribute('aria-label')).toBe(`${t('earnings.acceptance_rate')}: —`);
    expect(card()?.textContent).toContain('—');
  });

  it('shows the rate when there is one', async () => {
    await renderScreen(() => <PerformanceMetricsSection stats={summary(0.5)} />);
    expect(card()?.textContent).toContain('50%');
  });
});
