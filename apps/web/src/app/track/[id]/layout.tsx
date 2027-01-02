import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Seguimiento de tu viaje');

export default function TrackIdLayout({ children }: { children: ReactNode }) {
  return children;
}
