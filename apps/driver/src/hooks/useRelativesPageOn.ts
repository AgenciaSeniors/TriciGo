import { useCallback, useRef, useState } from 'react';
import { paymentService } from '@tricigo/api/services/payment';
import { useRefreshOnFocus } from './useRefreshOnFocus';

/**
 * Whether tricigo.com/recargar takes payments now. It is read again each time the screen or the
 * app comes back, because the page can be switched off meanwhile. Until the answer arrives, and
 * if it does not, it counts as off: the driver is sent to support, never to a page with no form.
 */
export function useRelativesPageOn(): boolean {
  const [on, setOn] = useState(false);
  const lastRead = useRef(0);
  useRefreshOnFocus(useCallback(() => {
    const read = ++lastRead.current;
    setOn(false);
    void (async () => {
      const answer = await paymentService.isRelativesPageOn().catch(() => false);
      if (read === lastRead.current) setOn(answer);
    })();
  }, []));
  return on;
}
