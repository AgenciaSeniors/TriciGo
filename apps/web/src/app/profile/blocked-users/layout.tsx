import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Usuarios bloqueados');

export default function ProfileBlockedUsersLayout({ children }: { children: ReactNode }) {
  return children;
}
