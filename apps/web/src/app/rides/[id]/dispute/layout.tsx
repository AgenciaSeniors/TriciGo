import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Disputa de viaje');

export default function RidesIdDisputeLayout({ children }: { children: ReactNode }) {
  return children;
}
