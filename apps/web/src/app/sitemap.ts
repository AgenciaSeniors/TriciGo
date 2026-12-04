import type { MetadataRoute } from 'next';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://tricigo.com';

  // Static pages. No lastModified: a date that is always "now" says nothing to
  // a crawler, and these pages have no edit date to give (TG-16).
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: baseUrl, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${baseUrl}/book`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${baseUrl}/blog`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${baseUrl}/empresas`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/conductores`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/support`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${baseUrl}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/terms`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/refunds`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/delivery-policy`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/contact`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/aml`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${baseUrl}/cookies`, changeFrequency: 'yearly', priority: 0.3 },
  ];

  // Every published post. 1000 is the most rows PostgREST returns in one
  // request; the index (/blog) paginates the same list (TG-16, gap 10).
  let blogRoutes: MetadataRoute.Sitemap = [];
  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    const { data: posts } = await supabase
      .from('blog_posts')
      .select('slug, updated_at')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(1000);

    if (posts) {
      blogRoutes = posts.map((post) => ({
        url: `${baseUrl}/blog/${post.slug}`,
        lastModified: new Date(post.updated_at),
        changeFrequency: 'monthly' as const,
        priority: 0.6,
      }));
    }
  } catch {
    // Best-effort: if blog posts fetch fails, just use static routes
  }

  // The /transporte subtree, airport routes, per-service landings and /uber-cuba
  // are intentionally omitted (noindexed, region-neutral public surface).
  return [...staticRoutes, ...blogRoutes];
}
