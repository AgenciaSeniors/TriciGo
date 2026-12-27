import { useEffect, useState } from 'react';
import { walletService } from '@tricigo/api';
import { subscribeConnectivity } from '@/lib/connectivity';
import { DEFAULT_COMMISSION_RATE } from '@/utils/driverPayment';

const RETRY_MS = 30_000;

/** The last rate that was read: the next offer opens with its figures, without waiting. */
let known: number | null = null;

/** For the tests: each one starts without a rate. */
export function forgetCommissionRate(): void { known = null; }

async function readRate(): Promise<number> {
  const value = await walletService.getConfigValue('commission_rate');
  const rate = parseFloat(String(value ?? '').replace(/"/g, ''));
  // Read, and with no rate in it: the server charges the default too (complete_ride_and_pay).
  return rate > 0 && rate < 1 ? rate : DEFAULT_COMMISSION_RATE;
}

/**
 * platform_config.commission_rate, or null while it is not known (TG-109). It used to start at 15 %
 * and stay there when the read failed, so an offer said a commission and what the driver keeps that
 * nobody had read. With null only the fare is said. A failed read is tried again: when the
 * connection is back, and every 30 s.
 */
export function useCommissionRate(): number | null {
  const [rate, setRate] = useState(known);
  useEffect(() => {
    let gone = false;
    let reading = false;
    let read = false;
    const ask = () => {
      if (reading || read) return;
      reading = true;
      readRate()
        .then((value) => { read = true; known = value; if (!gone) setRate(value); })
        .catch(() => { /* asked again below; the last rate that was read stays */ })
        .finally(() => { reading = false; });
    };
    ask();
    const timer = setInterval(ask, RETRY_MS);
    const offNetwork = subscribeConnectivity(ask);
    return () => { gone = true; clearInterval(timer); offNetwork(); };
  }, []);
  return rate;
}
