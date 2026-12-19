// @react-native-community/datetimepicker: the system's dialog. A test reads what it was given
// (value, mode, limits) and chooses with `pickDate`, as the person would.
import { act, useEffect } from 'react';

export interface DateTimePickerEvent { type: 'set' | 'dismissed' }
export interface PickerProps {
  value: Date;
  mode?: 'date' | 'time';
  minimumDate?: Date;
  maximumDate?: Date;
  /** The zone the dialog shows its date in; the phone's when absent. */
  timeZoneName?: string;
  onChange?: (event: DateTimePickerEvent, date?: Date) => void;
}

let open: PickerProps | null = null;
let openings = 0;

export default function DateTimePicker(props: PickerProps) {
  open = props;
  const { mode, onChange } = props;
  const at = props.value.getTime();
  // Android opens its dialog again, on `value`, whenever one of these three changes
  // (showOrUpdatePicker, datetimepicker 8.6.0): a day tapped and not yet accepted is lost.
  useEffect(() => { openings += 1; }, [onChange, at, mode]);
  return <div data-testid={`picker-${props.mode}`} />;
}

/** How many times Android has opened its dialog, over the one already on screen included. */
export function dialogOpenings(): number {
  return openings;
}

/** The dialog on screen. */
export function openPicker(): PickerProps {
  if (!open || !document.querySelector(`[data-testid="picker-${open.mode}"]`)) throw new Error('No date picker is open');
  return open;
}

export async function pickDate(date: Date): Promise<void> {
  const { onChange } = openPicker();
  await act(async () => { onChange?.({ type: 'set' }, date); });
}

/**
 * Chooses a day and an hour as the person reads them on the dialog: in the zone the dialog was told
 * to show (`timeZoneName`, only UTC or none are supported), else in the phone's zone.
 */
export async function pickWallClock(year: number, month: number, day: number, hour: number, minute: number): Promise<void> {
  const { timeZoneName } = openPicker();
  if (timeZoneName && timeZoneName !== 'UTC') throw new Error(`pickWallClock does not know the zone ${timeZoneName}`);
  await pickDate(timeZoneName === 'UTC'
    ? new Date(Date.UTC(year, month - 1, day, hour, minute))
    : new Date(year, month - 1, day, hour, minute));
}

export async function dismissPicker(): Promise<void> {
  const { onChange } = openPicker();
  await act(async () => { onChange?.({ type: 'dismissed' }); });
}
