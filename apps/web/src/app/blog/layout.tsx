import type { Metadata } from 'next';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  // An object, not a plain 'Blog': a string title here ends the root template
  // for the pages below, and blog posts lost their "| TriciGo" (TG-50).
  title: { default: 'Blog', template: '%s | TriciGo' },
  description:
    'Noticias, consejos y actualizaciones sobre movilidad urbana. Lee el blog de TriciGo.',
  alternates: {
    canonical: 'https://tricigo.com/blog',
  },
  ...pageShareMetadata({
    title: 'Blog — TriciGo',
    description:
      'Noticias, consejos y actualizaciones sobre movilidad urbana.',
    url: 'https://tricigo.com/blog',
  }),
};

export default function BlogLayout({ children }: { children: React.ReactNode }) {
  return children;
}
