import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Seguridad');

export default function ProfileSafetyLayout({ children }: { children: ReactNode }) {
  return children;
}
