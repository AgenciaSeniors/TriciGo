import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Contactos de confianza');

export default function ProfileTrustedContactsLayout({ children }: { children: ReactNode }) {
  return children;
}
