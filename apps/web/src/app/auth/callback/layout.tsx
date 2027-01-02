import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Iniciando sesión');

export default function AuthCallbackLayout({ children }: { children: ReactNode }) {
  return children;
}
