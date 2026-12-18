import { useEffect, useState } from 'react';
import { driverService } from '@tricigo/api';

// TG-4: the bicycle is offered only once the server takes it (00782, bicycles_supported). A positive answer is kept for
// the session; a negative one is asked again on the next screen that needs it.
let supported: boolean | null = null;

/** Clears the remembered answer (tests). */
export function resetBicycleSupported(): void {
  supported = null;
}

/** true when the server takes bicycles, false when it does not or could not be asked, null while asking. */
export function useBicycleSupported(): boolean | null {
  const [value, setValue] = useState<boolean | null>(supported);
  useEffect(() => {
    if (supported) return;
    let alive = true;
    driverService.isBicycleSupported().then((ok) => {
      if (ok) supported = true;
      if (alive) setValue(ok);
    });
    return () => {
      alive = false;
    };
  }, []);
  return value;
}
