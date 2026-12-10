// ============================================================
// A blog post's tab title (TG-50).
//
// The blog layout passes on the "%s | TriciGo" template, so a post reads
// "TriciCoin: … | TriciGo". A post whose own title already names TriciGo uses
// it as it is, so the brand is not shown twice.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';

const blog = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/blog-server', () => ({
  getPostBySlugServer: blog.post,
  getPublishedPostsServer: async () => [],
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({ default: () => null }));

import { generateMetadata } from '../app/blog/[slug]/page';

function post(title: string) {
  return {
    id: 'p1',
    slug: 'un-post',
    title_es: title,
    excerpt_es: 'Resumen.',
    cover_image_url: null,
    published_at: '2026-11-01T15:00:00Z',
    updated_at: '2026-11-02T15:00:00Z',
  };
}

async function titleOf(title: string) {
  blog.post.mockResolvedValue(post(title));
  return (await generateMetadata({ params: Promise.resolve({ slug: 'un-post' }) })).title;
}

beforeEach(() => blog.post.mockReset());

describe('blog post title', () => {
  it('leaves the brand to the template', async () => {
    expect(await titleOf('TriciCoin: tu billetera para moverte sin efectivo')).toBe(
      'TriciCoin: tu billetera para moverte sin efectivo',
    );
  });

  it('uses a title that already names TriciGo as it is', async () => {
    expect(await titleOf('Cómo pedir tu primer viaje en TriciGo')).toEqual({
      absolute: 'Cómo pedir tu primer viaje en TriciGo',
    });
    expect(await titleOf('Novedades de tricigo')).toEqual({ absolute: 'Novedades de tricigo' });
  });
});
