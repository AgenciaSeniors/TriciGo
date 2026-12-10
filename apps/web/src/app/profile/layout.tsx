import type { ReactNode } from 'react';
import { privatePageMetadata } from '@/lib/siteMetadata';
import ProfileGuard from './ProfileGuard';

// A server component, so /profile can have its own title (TG-127): the guard is a client one.
export const metadata = privatePageMetadata('Mi perfil');

export default function ProfileLayout({ children }: { children: ReactNode }) {
  return <ProfileGuard>{children}</ProfileGuard>;
}
