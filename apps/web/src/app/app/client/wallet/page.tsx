'use client';

import { RechargeReturn } from '@/components/RechargeReturn';

/** https://tricigo.com/app/client/wallet?intent=<id>: see RechargeReturn. */
export default function ClientWalletReturnPage() {
  return <RechargeReturn app="client" />;
}
