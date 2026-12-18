import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Contacto de emergencia');

export default function ProfileEmergencyContactLayout({ children }: { children: ReactNode }) {
  return children;
}
