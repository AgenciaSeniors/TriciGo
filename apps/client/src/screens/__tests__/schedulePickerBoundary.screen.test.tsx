import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@tricigo/api';
import * as picker from '@tricigo/screen-test/datetimepicker';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';

const { dismissPicker, openPicker, pickWallClock } = picker;

// December 31, 23:45:30 in Havana. Cuba retained UTC−4 for winter 2026–27.
const server = Date.parse('2027-01-01T03:45:30Z');
const pickup = new Date('2027-01-01T04:45:00Z');
const platform = Platform as { OS: string };
const originalOS = platform.OS;
const day = () => getButton(new RegExp('^' + tr('schedule.day') + ':'));
const hour = () => getButton(new RegExp('^' + tr('schedule.hour') + ':'));

beforeEach(() => {
  vi.spyOn(api, 'serverNowMs').mockReturnValue(server);
});

afterEach(() => {
  platform.OS = originalOS;
  vi.restoreAllMocks();
});

describe.each(['android', 'ios'])('native schedule picker on %s', os => {
  it.each([-1, 1])('uses the server window with a phone offset of %i hour', async offset => {
    platform.OS = os;
    vi.spyOn(Date, 'now').mockReturnValue(server + offset * 3_600_000);
    const onChange = vi.fn();
    await renderScreen(ScheduleRideRow, { value: pickup, onChange });
    await press(day());

    // #1855 introduced the Android calendar harness and local-noon dates
    // together. The PR base predates both. Never infer the contract from props.
    if (os === 'android' && 'calendarDays' in picker) {
      expect(openPicker()).toMatchObject({
        mode: 'date',
        timeZoneName: undefined,
        value: new Date(2027, 0, 1, 12),
        minimumDate: new Date(2027, 0, 1, 12),
        maximumDate: new Date(2027, 0, 7, 12),
      });
      await pickWallClock(2027, 1, 7, 12, 0);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date('2027-01-07T04:45:00Z'));
      return;
    }

    // The spinner displays Cuban wall time in UTC. Round the minimum up
    // to the next full minute. Seven days from the server still ends on Jan 7.
    expect(openPicker()).toMatchObject({
      mode: 'date',
      timeZoneName: 'UTC',
      value: new Date('2027-01-01T00:45:00Z'),
      minimumDate: new Date('2027-01-01T00:16:00Z'),
      maximumDate: new Date('2027-01-07T23:45:00Z'),
    });
  });
});

it('iOS commits only the last turn of the wheel when Done is pressed', async () => {
  platform.OS = 'ios';
  const onChange = vi.fn();
  await renderScreen(ScheduleRideRow, { value: pickup, onChange });
  await press(hour());
  await pickWallClock(2027, 1, 1, 0, 20);
  await pickWallClock(2027, 1, 1, 0, 25);
  expect(onChange).not.toHaveBeenCalled();
  await press(getButton(tr('done')));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date('2027-01-01T04:25:00Z'));
});

it('iOS forgets an unconfirmed time when the rider switches to the day field', async () => {
  platform.OS = 'ios';
  const onChange = vi.fn();
  await renderScreen(ScheduleRideRow, { value: pickup, onChange });
  await press(hour());
  await pickWallClock(2027, 1, 1, 1, 30);
  await press(day());
  expect(openPicker()).toMatchObject({ mode: 'date', value: new Date('2027-01-01T00:45:00Z') });
  await press(getButton(tr('done')));
  expect(onChange).not.toHaveBeenCalled();
});

it('Android can dismiss and reopen the hour before committing a single selection', async () => {
  platform.OS = 'android';
  const onChange = vi.fn();
  await renderScreen(ScheduleRideRow, { value: pickup, onChange });
  await press(hour());
  await dismissPicker();
  expect(onChange).not.toHaveBeenCalled();
  await press(hour());
  expect(openPicker()).toMatchObject({ mode: 'time', value: new Date('2027-01-01T00:45:00Z') });
  await pickWallClock(2027, 1, 1, 0, 25);
  expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date('2027-01-01T04:25:00Z'));
});
