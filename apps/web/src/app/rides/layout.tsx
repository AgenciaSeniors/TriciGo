import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Historial de viajes');

export default function RidesLayout({ children }: { children: ReactNode }) {
  return children;
}
