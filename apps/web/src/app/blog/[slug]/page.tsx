import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import { JsonLd } from '@/components/JsonLd';
import { readBlogView, type BlogPostView } from '@/lib/blogView';
import { sanitizeHtml } from '@/lib/sanitize';
import { looksLikeHtml, parseTextBlocks } from '@/lib/textBlocks';
import { TextBlocksView } from '@/components/TextBlocksView';
import { BlogShareButton } from '@/components/BlogShareButton';
import { cubaTimeZone } from '@tricigo/utils/date';
import { articleTitle } from '@/lib/articleTitle';
import { articleImages, articlePublisher } from '@/lib/siteJsonLd';
import { APP_STORE_CLIENT, PLAY_STORE_CLIENT } from '@/lib/storeLinks';
import './article.css';

// Server-rendered article: crawlers receive the title, body and structured data
// in the initial HTML (previously this was a 'use client' page that fetched in
// useEffect → empty for bots). Spanish is the canonical locale.
//
// src/middleware.ts reads the post and keeps it for an hour. A slug with no post
// does not get here, and a post that could not be read is an error (TG-16).

const SITE = 'https://tricigo.com';
const sidePadding = 'min(1.5rem, 5vw)';

// DOMPurify runs on jsdom here, takes several ms and gets slower with each call,
// and this page renders on every visit: each version of a post is cleaned once.
const cleanBodies = new Map<string, { dirty: string; clean: string }>();

function cleanBody({ slug, body_es: dirty }: BlogPostView['post']): string {
  const known = cleanBodies.get(slug);
  if (known?.dirty === dirty) return known.clean;
  const clean = sanitizeHtml(dirty);
  cleanBodies.set(slug, { dirty, clean });
  return clean;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('es-CU', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: cubaTimeZone(iso),
  });
}

export async function generateMetadata(): Promise<Metadata> {
  const { post } = await readBlogView<BlogPostView>();
  const title = articleTitle(post);
  const url = `${SITE}/blog/${post.slug}`;
  return {
    // The blog layout adds "| TriciGo"; a title that already names TriciGo is
    // used as it is, so the brand does not show twice (TG-50).
    title: /tricigo/i.test(title) ? { absolute: title } : title,
    description: post.excerpt_es,
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      title,
      description: post.excerpt_es,
      url,
      siteName: 'TriciGo',
      ...(post.published_at ? { publishedTime: post.published_at } : {}),
      ...(post.cover_image_url ? { images: [{ url: post.cover_image_url }] } : {}),
    },
    twitter: {
      // Every post now has a 1200x630 image: its cover_image_url when set,
      // otherwise the dynamic branded card from blog/[slug]/opengraph-image.tsx.
      card: 'summary_large_image',
      title,
      description: post.excerpt_es,
    },
  };
}

export default async function BlogPostPage() {
  const { post, related } = await readBlogView<BlogPostView>();
  const title = articleTitle(post);
  const url = `${SITE}/blog/${post.slug}`;

  const articleJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description: post.excerpt_es,
    image: articleImages(post),
    ...(post.published_at ? { datePublished: post.published_at } : {}),
    dateModified: post.updated_at ?? post.published_at ?? undefined,
    author: articlePublisher,
    publisher: articlePublisher,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${SITE}/blog` },
      { '@type': 'ListItem', position: 3, name: title, item: url },
    ],
  };

  return (
    <main
      style={{ maxWidth: 800, margin: '0 auto', paddingBlock: '2rem', paddingInline: sidePadding, overflowWrap: 'anywhere' }}
    >
      <JsonLd data={articleJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />

      {/* Breadcrumb (matches the BreadcrumbList JSON-LD above) */}
      <nav aria-label="Migas" style={{ fontSize: '0.8rem', color: 'var(--text-tertiary)', marginBottom: '1.5rem' }}>
        <Link href="/" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Inicio</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <Link href="/blog" style={{ color: 'var(--text-tertiary)', textDecoration: 'none' }}>Blog</Link>
        <span style={{ margin: '0 0.4rem' }}>/</span>
        <span style={{ display: 'inline-block', maxWidth: '100%', color: 'var(--text-secondary)' }}>{title}</span>
      </nav>

      {post.cover_image_url && (
        <div style={{ position: 'relative', width: '100%', height: 300, marginBottom: '1.5rem' }}>
          <Image
            src={post.cover_image_url}
            alt={title}
            fill
            style={{ objectFit: 'cover', borderRadius: '1rem' }}
            sizes="(max-width: 800px) 100vw, 800px"
            priority
          />
        </div>
      )}

      <h1 style={{ fontSize: 'clamp(1.5rem, 15vw, 2rem)', fontWeight: 800, marginBottom: '0.5rem' }}>{title}</h1>

      {post.published_at && (
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.85rem', marginBottom: '2rem' }}>
          {formatDate(post.published_at)}
        </p>
      )}

      {/* F82 (TG-128): a post written as plain text shows its paragraphs and
          lists; one written in HTML stays sanitized HTML. */}
      {looksLikeHtml(post.body_es) ? (
        <div
          className="blog-article-body"
          style={{ lineHeight: 1.8, color: 'var(--text-primary)', fontSize: '1rem' }}
          dangerouslySetInnerHTML={{ __html: cleanBody(post) }}
        />
      ) : (
        <div style={{ lineHeight: 1.8, color: 'var(--text-primary)', fontSize: '1rem' }}>
          <TextBlocksView blocks={parseTextBlocks(post.body_es)} />
        </div>
      )}

      {/* I15 (TG-128): every post ends with a way to book and to share it. */}
      <section
        aria-label="Pide tu viaje"
        style={{
          marginTop: '2.5rem',
          paddingBlock: '1.5rem',
          paddingInline: sidePadding,
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          background: 'var(--bg-card)',
        }}
      >
        <p style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '0.4rem' }}>
          ¿Te mueves hoy?
        </p>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1rem' }}>
          Pide un triciclo, una moto o un auto desde la web o desde la app de TriciGo.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
          <Link
            href="/book"
            style={{
              padding: '0.7rem 1.2rem',
              borderRadius: '0.75rem',
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              fontWeight: 700,
              fontSize: '0.9rem',
              textDecoration: 'none',
            }}
          >
            Pedir un viaje
          </Link>
          <a
            href={PLAY_STORE_CLIENT}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--primary-text)', fontWeight: 700, fontSize: '0.9rem' }}
          >
            Descargar la app para Android
          </a>
          <a
            href={APP_STORE_CLIENT}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--primary-text)', fontWeight: 700, fontSize: '0.9rem' }}
          >
            Descargar la app para iPhone
          </a>
        </div>
        <div style={{ marginTop: '1rem' }}>
          <BlogShareButton url={url} title={title} />
        </div>
      </section>

      {/* Related posts — internal linking + dwell time */}
      {related.length > 0 && (
        <section style={{ marginTop: '3rem', paddingTop: '2rem', borderTop: '1px solid var(--border-light)' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '1rem', color: 'var(--text-primary)' }}>
            Sigue leyendo
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13.75rem), 1fr))', gap: '1rem' }}>
            {related.map((r) => (
              <Link
                key={r.id}
                href={`/blog/${r.slug}`}
                style={{
                  textDecoration: 'none',
                  color: 'inherit',
                  display: 'block',
                  border: '1px solid var(--border-light)',
                  borderRadius: '0.75rem',
                  paddingBlock: '1.1rem',
                  paddingInline: 'min(1.1rem, 5vw)',
                }}
              >
                <h3 style={{ fontSize: '0.98rem', fontWeight: 700, marginBottom: '0.4rem', color: 'var(--text-primary)', lineHeight: 1.35 }}>
                  {articleTitle(r)}
                </h3>
                <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--primary-text)' }}>Leer &rarr;</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
