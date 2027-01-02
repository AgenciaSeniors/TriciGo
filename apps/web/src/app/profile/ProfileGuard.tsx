'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { SignedIn } from '@/components/SignedIn';

/**
 * Pages of /profile that show nothing of the account. They open at once, also
 * without a session or a connection: whoever needs help may have neither.
 */
const OPEN_PAGES = ['/profile/help', '/profile/about'];

/** The guard of every page under /profile (BUG-015, TG-17). */
export default function ProfileGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return OPEN_PAGES.includes(pathname) ? <>{children}</> : <SignedIn>{children}</SignedIn>;
}
