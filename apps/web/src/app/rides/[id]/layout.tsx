import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Detalle del viaje');

export default function RidesIdLayout({ children }: { children: ReactNode }) {
  return children;
}
