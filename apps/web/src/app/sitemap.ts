import type { MetadataRoute } from 'next';
import { createClient } from '@supabase/supabase-js';
import { getAllProvinceSlugs } from '@/lib/coverage';
import { getAllCityParams } from '@/lib/cities';
import { getAllServiceSlugs } from '@/lib/services';
import { AIRPORT, getAllRouteSlugs } from '@/lib/airport-routes';
import { LEGAL_UPDATED } from '@/lib/legalDates';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/** `lastModified` when there is a real date, nothing otherwise. */
function lastModified(date: string | undefined): { lastModified?: Date } {
  return date ? { lastModified: new Date(date) } : {};
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = 'https://tricigo.com';

  let posts: { slug: string; updated_at: string }[] = [];
  const cmsUpdated = new Map<string, string>();
  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey);
    // Every published post. 1000 is the most rows PostgREST returns in one
    // request; the index (/blog) paginates the same list (TG-16, gap 10).
    const { data: rows } = await supabase
      .from('blog_posts')
      .select('slug, updated_at')
      .eq('is_published', true)
      .order('published_at', { ascending: false })
      .limit(1000);
    posts = rows ?? [];
    // /terms and /privacy are edited in the admin panel.
    const { data: legal } = await supabase
      .from('cms_content')
      .select('slug, updated_at')
      .in('slug', ['terms', 'privacy']);
    for (const row of legal ?? []) cmsUpdated.set(row.slug, row.updated_at);
  } catch {
    // Best-effort: without Supabase the sitemap still lists every page of the code.
  }

  const lastPostEdit = posts.map((p) => p.updated_at).sort().at(-1);

  // Static pages. lastModified only where there is a real date of the last
  // edit: one that is always "now" says nothing to a crawler (TG-16). /book
  // and /support are out: without a session they only offer the login (TG-127).
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: baseUrl, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${baseUrl}/blog`, ...lastModified(lastPostEdit), changeFrequency: 'daily', priority: 0.7 },
    { url: `${baseUrl}/empresas`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${baseUrl}/conductores`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/recargar`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${baseUrl}/contact`, changeFrequency: 'yearly', priority: 0.3 },
    ...['terms', 'privacy'].map((slug) => ({
      url: `${baseUrl}/${slug}`,
      ...lastModified(cmsUpdated.get(slug)),
      changeFrequency: 'yearly' as const,
      priority: 0.3,
    })),
    ...Object.entries(LEGAL_UPDATED).map(([path, date]) => ({
      url: `${baseUrl}${path}`,
      ...lastModified(date),
      changeFrequency: 'yearly' as const,
      priority: 0.3,
    })),
  ];

  // The pages that place TriciGo in Cuba (TG-16, decided 2026-11-27): the
  // coverage hub with every province and city, the airport routes, the four
  // service landings and /uber-cuba. Each one declares its own canonical.
  const cubaRoutes: MetadataRoute.Sitemap = [
    { url: `${baseUrl}/transporte`, changeFrequency: 'monthly', priority: 0.7 },
    ...getAllProvinceSlugs().map((slug) => ({
      url: `${baseUrl}/transporte/${slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
    ...getAllCityParams().map(({ provincia, ciudad }) => ({
      url: `${baseUrl}/transporte/${provincia}/${ciudad}`,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
    { url: `${baseUrl}${AIRPORT.hubPath}`, changeFrequency: 'monthly', priority: 0.6 },
    ...getAllRouteSlugs().map((slug) => ({
      url: `${baseUrl}${AIRPORT.hubPath}/${slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
    ...getAllServiceSlugs().map((slug) => ({
      url: `${baseUrl}/${slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
    { url: `${baseUrl}/uber-cuba`, changeFrequency: 'monthly', priority: 0.8 },
  ];

  const blogRoutes: MetadataRoute.Sitemap = posts.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    ...lastModified(post.updated_at),
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  return [...staticRoutes, ...cubaRoutes, ...blogRoutes];
}
