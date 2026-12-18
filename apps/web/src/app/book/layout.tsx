import type { ReactNode } from 'react';
import { AUTH_STORAGE_KEY } from '@tricigo/api/client';
import { bookSignedOutRedirectScript } from '@/lib/bookSignedOutRedirect';
import { privatePageMetadata } from '@/lib/siteMetadata';

// Without a session /book only sends to the login, so it has nothing to show in a search result.
export const metadata = privatePageMetadata('Solicitar viaje');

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
