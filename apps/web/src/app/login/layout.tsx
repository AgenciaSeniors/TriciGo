import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Iniciar sesión');

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
