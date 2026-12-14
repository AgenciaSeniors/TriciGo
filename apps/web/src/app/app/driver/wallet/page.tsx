'use client';

import { RechargeReturn } from '@/components/RechargeReturn';

/** https://tricigo.com/app/driver/wallet?intent=<id>: see RechargeReturn. */
export default function DriverWalletReturnPage() {
  return <RechargeReturn app="driver" />;
}
