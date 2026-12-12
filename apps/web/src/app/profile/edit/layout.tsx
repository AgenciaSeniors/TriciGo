import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';

export const metadata = privatePageMetadata('Editar perfil');

export default function ProfileEditLayout({ children }: { children: ReactNode }) {
  return children;
}
