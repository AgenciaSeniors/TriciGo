import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // Not /login: a crawler that cannot read it never sees its noindex (TG-127).
      disallow: ['/api/'],
    },
    sitemap: 'https://tricigo.com/sitemap.xml',
  };
}
