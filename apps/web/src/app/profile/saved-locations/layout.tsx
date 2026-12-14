import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Ubicaciones guardadas');

export default function ProfileSavedLocationsLayout({ children }: { children: ReactNode }) {
  return children;
}
