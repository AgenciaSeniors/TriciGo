import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Verifica tu teléfono');

export default function VerifyPhoneLayout({ children }: { children: ReactNode }) {
  return children;
}
