import type { Metadata } from 'next';
import { NotFoundContent } from './NotFoundContent';

// What a notFound() and an unknown route show (TG-16). Next's default page is
// in English, and since the root layout no longer streams every page, its
// "404: This page could not be found." also became the tab title. Next adds
// <meta name="robots" content="noindex"> to this page by itself.
//
// The body is a client component (NotFoundContent), so it follows the web's
// language (not_found.* in web.json); the tab title stays the server's.
export const metadata: Metadata = {
  title: 'Página no encontrada',
};

export default function NotFound() {
  return <NotFoundContent />;
}
