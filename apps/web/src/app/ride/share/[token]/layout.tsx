import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Viaje compartido');

export default function RideShareTokenLayout({ children }: { children: ReactNode }) {
  return children;
}
