import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('TriciCoin');

export default function WalletLayout({ children }: { children: ReactNode }) {
  return children;
}
