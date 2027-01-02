import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { CmsContent } from '@tricigo/api';

// Server-side reads of the CMS pages (/terms, /privacy), so their text is in
// the HTML the server sends (TG-16): before, the page loaded it in a
// useEffect and crawlers and phones without JavaScript saw "Cargando". Same
// pattern as lib/blog-server.ts: a fresh anon client, and best-effort — on
// missing env or a query error it returns null and the page falls back to
// its built-in text.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export type LegalCmsContent = Pick<CmsContent, 'title_es' | 'title_en' | 'body_es' | 'body_en'>;

export async function getCmsContentServer(slug: string): Promise<LegalCmsContent | null> {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  try {
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase
      .from('cms_content')
      .select('title_es, title_en, body_es, body_en')
      .eq('slug', slug)
      .maybeSingle();
    if (error || !data) return null;
    return data as LegalCmsContent;
  } catch {
    return null;
  }
}
