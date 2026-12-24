import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { scheduleToField } from '@tricigo/utils';
import * as api from '@tricigo/api';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';

// R9-04: adjusting the phone by an hour must not move the booking window.
// 23:32 in Havana. The default pickup is one hour ahead, rounded up to five minutes.
const server = Date.parse('2026-12-19T03:32:00Z');
const minute = 60_000;

describe.each([-60, 60])('scheduled pickup with a phone offset of %i minutes', offset => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(server + offset * minute);
    vi.spyOn(api, 'serverNowMs').mockReturnValue(server);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('offers the same first pickup across midnight in Cuba', async () => {
    const onChange = vi.fn();
    const { container } = await renderScreen(ScheduleRideRow, { value: null, onChange });
    const toggle = container.querySelector<HTMLElement>('[role="switch"]')!;
    expect(toggle.getAttribute('aria-label')).toBe(tr('schedule.toggle', { ns: 'common' }));
    await press(toggle);
    const expected = new Date('2026-12-19T04:35:00Z');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(expected);
    expect(scheduleToField(new Date(server))).toBe('2026-12-18T23:32');
    expect(scheduleToField(expected)).toBe('2026-12-19T00:35');
  });

  it.each([25, 30])('checks a pickup %i minutes from server time', async lead => {
    const value = new Date(server + lead * minute);
    await renderScreen(ScheduleRideRow, { value, onChange: vi.fn() });
    const warning = tr('schedule.too_soon', { ns: 'common' });
    if (lead < 30) expect(screenText()).toContain(warning);
    else expect(screenText()).not.toContain(warning);
  });
});
