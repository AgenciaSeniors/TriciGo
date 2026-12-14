import type { Metadata } from 'next';
import { NotFoundContent } from './NotFoundContent';

// What a notFound() and an unknown route show (TG-16). Next's default page is
// in English, and since the root layout no longer streams every page, its
// "404: This page could not be found." also became the tab title. Next adds
// <meta name="robots" content="noindex"> to this page by itself.
//
// Only a path with no route gets this page in the HTML. After a notFound() the
// HTML is empty until JavaScript runs, so a missing address must not reach its
// page: `dynamicParams = false` stops it, or src/middleware.ts for the blog.
export const metadata: Metadata = {
  title: 'Página no encontrada',
};

export default function NotFound() {
  return <NotFoundContent />;
}
