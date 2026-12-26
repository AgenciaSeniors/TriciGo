import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  ...privatePageMetadata('Mis créditos de viaje'),
  // The history shows texts that people wrote. Safari on iPhone turns the numbers, addresses and
  // dates of a page into links by itself: not here.
  formatDetection: { telephone: false, date: false, address: false, email: false },
};

export default function WalletLayout({ children }: { children: ReactNode }) {
  return children;
}
