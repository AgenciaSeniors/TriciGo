'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/Button';

/** The button that opens the photos of the device for a licence. `name` says whose it is to a screen reader. */
export function LicensePicker({ label, name, small, wide, busy, disabled, onPick }: {
  label: string;
  name?: string;
  small?: boolean;
  wide?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button small={small} wide={wide} busy={busy} disabled={disabled} aria-label={name} onClick={() => input.current?.click()}>{label}</Button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same photo can be picked again after an error.
          e.target.value = '';
          if (file) onPick(file);
        }}
      />
    </>
  );
}
