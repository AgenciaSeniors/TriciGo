// @react-native-community/datetimepicker: the system's dialog. A test reads what it was given
// (value, mode, limits) and chooses with `pickDate`, as the person would.
import { act } from 'react';

export interface DateTimePickerEvent { type: 'set' | 'dismissed' }
export interface PickerProps {
  value: Date;
  mode?: 'date' | 'time';
  minimumDate?: Date;
  maximumDate?: Date;
  onChange?: (event: DateTimePickerEvent, date?: Date) => void;
}

let open: PickerProps | null = null;

export default function DateTimePicker(props: PickerProps) {
  open = props;
  return <div data-testid={`picker-${props.mode}`} />;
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

export async function dismissPicker(): Promise<void> {
  const { onChange } = openPicker();
  await act(async () => { onChange?.({ type: 'dismissed' }); });
}
