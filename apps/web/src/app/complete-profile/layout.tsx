import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Completa tu perfil');

export default function CompleteProfileLayout({ children }: { children: ReactNode }) {
  return children;
}
