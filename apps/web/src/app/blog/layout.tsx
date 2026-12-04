import type { Metadata } from 'next';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Blog',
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
