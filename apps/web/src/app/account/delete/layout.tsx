import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Eliminar tu cuenta');

export default function AccountDeleteLayout({ children }: { children: ReactNode }) {
  return children;
}
