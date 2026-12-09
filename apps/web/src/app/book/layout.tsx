import type { ReactNode } from 'react';
import { AUTH_STORAGE_KEY } from '@tricigo/api/client';
import { bookSignedOutRedirectScript } from '@/lib/bookSignedOutRedirect';

/**
 * /book: a script in the HTML sends a browser with no saved session to the
 * login before the page's JavaScript loads (TG-61). See
 * lib/bookSignedOutRedirect.ts.
 */
export default function BookLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: bookSignedOutRedirectScript(AUTH_STORAGE_KEY) }} />
      {children}
    </>
  );
}
