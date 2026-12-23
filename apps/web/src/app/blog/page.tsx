import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import BlogReadError from './BlogReadError';
import { articleTitle } from '@/lib/articleTitle';
import { blogPageHref, parseBlogPage } from '@/lib/blogPagination';
import { readBlogView, type BlogIndexView } from '@/lib/blogView';
import { pageShareMetadata } from '@/lib/siteMetadata';
import { cubaTimeZone } from '@tricigo/utils/date';

// Server-rendered so crawlers get the full post list (titles, excerpts, links)
// in the initial HTML. Rendered on every visit (it reads ?q= and ?page=); the
// browser keeps it for an hour, by the /blog Cache-Control in next.config.ts.
// Spanish is the canonical locale (<html lang="es">).

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('es-CU', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: cubaTimeZone(iso),
  });
}

const sidePadding = 'min(1.5rem, 5vw)';
const panelPadding = { paddingBlock: '1.5rem', paddingInline: sidePadding };

interface BlogSearchParams {
  q?: string | string[];
  page?: string | string[];
}

// Next passes repeated parameters as an array. Match the middleware's
// searchParams.get('q') on later pages, including a blank first value.
function searchQuery(q: BlogSearchParams['q']): string {
  return ((Array.isArray(q) ? q[0] : q) ?? '').trim();
}

// Page 1 keeps what blog/layout.tsx says (canonical /blog). Page 2 onwards has
// its own canonical, so Google does not take it for a copy of /blog and drop
// the posts that only it links to. Search results stay out of the index.
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<BlogSearchParams>;
}): Promise<Metadata> {
  const { q, page } = await searchParams;
  if (searchQuery(q)) return { robots: { index: false, follow: true } };
  const n = parseBlogPage(page);
  if (n === null || n === 1) return {};
  const title = `Blog, página ${n}`;
  const url = `https://tricigo.com/blog?page=${n}`;
  return {
    title,
    alternates: { canonical: url },
    // Without it, a shared page 2 showed the title and the address of /blog (TG-430).
    ...pageShareMetadata({
      title: `${title} | TriciGo`,
      description: 'Noticias, consejos y actualizaciones sobre movilidad urbana.',
      url,
    }),
  };
}

// src/middleware.ts reads every page of the index, the first one included, so
// that a failed read can tell the browser not to keep the answer (TG-361).
// Page 1 always exists: when nothing was handed over, its read failed, and it
// offers a retry instead of the list (TG-317).
async function firstPage(): Promise<BlogIndexView | null> {
  return readBlogView<BlogIndexView>().catch(() => null);
}

export default async function BlogPage({
  searchParams,
}: {
  searchParams: Promise<BlogSearchParams>;
}) {
  const { q, page } = await searchParams;
  const query = searchQuery(q);
  // src/middleware.ts reads the list, with the same query. Page 1 always
  // exists and can offer a retry when its read fails. The others may not: one
  // that is missing does not get here, and one that could not be read is an
  // error (TG-16).
  const slice = parseBlogPage(page) === 1 ? await firstPage() : await readBlogView<BlogIndexView>();
  const posts = slice?.items ?? [];

  return (
    <main
      style={{ maxWidth: 800, margin: '0 auto', paddingBlock: '2rem', paddingInline: sidePadding, overflowWrap: 'anywhere' }}
    >
      <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem' }}>Blog</h1>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
        Noticias y guías para moverte por la ciudad
      </p>

      {/* Server-side search (GET → ?q=). Backs the WebSite SearchAction. */}
      <form
        method="get"
        action="/blog"
        role="search"
        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '0.5rem', marginBottom: '2rem' }}
      >
        <input
          type="search"
          className="input-base"
          name="q"
          defaultValue={query}
          placeholder="Buscar en el blog…"
          aria-label="Buscar en el blog"
          style={{
            flex: '1 1 10rem',
            // Without it WebKit keeps the field at its own minimum width and
            // pushes "Buscar" 5 px past a 360 px screen (TG-58).
            minWidth: 0,
            padding: '0.7rem 1rem',
            borderRadius: '0.75rem',
            fontSize: '0.95rem',
            // Keep the browser focus ring alongside the themed border.
            outline: 'revert',
          }}
        />
        <button
          type="submit"
          style={{
            padding: '0.7rem 1.4rem',
            borderRadius: '0.75rem',
            border: 'none',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            fontWeight: 700,
            fontSize: '0.9rem',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          Buscar
        </button>
      </form>

      {slice === null ? (
        <BlogReadError />
      ) : posts.length === 0 && query ? (
        // F83 (TG-128): a search with no result offers a way out.
        <div
          style={{
            border: '1px solid var(--border-light)',
            borderRadius: '1rem',
            ...panelPadding,
            color: 'var(--text-secondary)',
          }}
        >
          <p style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.5rem' }}>
            No encontramos publicaciones para «{query}».
          </p>
          <p style={{ marginBottom: '1rem' }}>
            Prueba con otra palabra, por ejemplo «triciclo», «tarifas» o «mensajería».
          </p>
          <Link href="/blog" style={{ color: 'var(--primary-text)', fontWeight: 700 }}>
            Ver todas las publicaciones
          </Link>
        </div>
      ) : posts.length === 0 ? (
        <p style={{ color: 'var(--text-secondary)' }}>Sin publicaciones aún</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
          {posts.map((post) => (
            <Link
              key={post.id}
              href={`/blog/${post.slug}`}
              aria-label={articleTitle(post)}
              style={{ textDecoration: 'none', color: 'inherit' }}
            >
              <article style={{ border: '1px solid var(--border-light)', borderRadius: '1rem', overflow: 'hidden' }}>
                {post.cover_image_url ? (
                  <div style={{ position: 'relative', width: '100%', height: 200 }}>
                    <Image
                      src={post.cover_image_url}
                      alt={articleTitle(post)}
                      fill
                      sizes="(max-width: 800px) 100vw, 800px"
                      style={{ objectFit: 'cover' }}
                    />
                  </div>
                ) : (
                  // Branded fallback header for posts without a cover image, so
                  // the listing stays uniform (mirrors the dynamic OG card).
                  <div
                    style={{
                      width: '100%',
                      height: 200,
                      background: 'var(--gradient-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Image
                      src="/logo-wordmark-white.png"
                      alt="TriciGo"
                      width={180}
                      height={43}
                      style={{ width: 180, height: 'auto', opacity: 0.95 }}
                    />
                  </div>
                )}
                <div style={panelPadding}>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.5rem' }}>
                    {articleTitle(post)}
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', marginBottom: '0.5rem' }}>
                    {post.excerpt_es}
                  </p>
                  {post.published_at && (
                    <time
                      dateTime={post.published_at}
                      style={{ color: 'var(--text-tertiary)', fontSize: '0.8rem', display: 'block' }}
                    >
                      {formatDate(post.published_at)}
                    </time>
                  )}
                </div>
              </article>
            </Link>
          ))}
        </div>
      )}

      {slice && slice.pages > 1 && (
        <nav
          aria-label="Páginas del blog"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            marginTop: '2.5rem',
            fontSize: '0.9rem',
          }}
        >
          {slice.page > 1 ? (
            <Link href={blogPageHref(slice.page - 1, query)} rel="prev" style={{ color: 'var(--primary-text)', fontWeight: 700 }}>
              ← Más recientes
            </Link>
          ) : (
            <span />
          )}
          <span style={{ color: 'var(--text-secondary)' }}>
            {`Página ${slice.page} de ${slice.pages}`}
          </span>
          {slice.page < slice.pages ? (
            <Link href={blogPageHref(slice.page + 1, query)} rel="next" style={{ color: 'var(--primary-text)', fontWeight: 700 }}>
              Anteriores →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </main>
  );
}
