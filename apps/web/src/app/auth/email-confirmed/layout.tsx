import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Confirmación de correo');

export default function AuthEmailConfirmedLayout({ children }: { children: ReactNode }) {
  return children;
}
