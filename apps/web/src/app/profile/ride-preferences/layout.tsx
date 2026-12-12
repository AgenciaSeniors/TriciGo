import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Preferencias de viaje');

export default function ProfileRidePreferencesLayout({ children }: { children: ReactNode }) {
  return children;
}
