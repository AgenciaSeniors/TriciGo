import { stripAccents } from './fuzzyMatch';

const norm = (s: string) => stripAccents(s.toLowerCase()).replace(/\s+/g, ' ').trim();

/**
 * Join address parts ("Calle 129 …, Reparto Reynold García, Matanzas",
 * municipality, province) with ", ", trimming each part and skipping one
 * that repeats the segment right before it.
 *
 * Imported POI addresses often already end with their city, and a
 * provincial capital has the same municipality and province name, so a
 * plain join showed "…, Matanzas, Matanzas, Matanzas" (QA R6-02). The
 * comparison ignores case and accents. A part that only CONTAINS the
 * previous one ("La Habana Vieja" before "La Habana") is kept.
 */
export function joinAddressParts(...parts: Array<string | null | undefined>): string {
  const out: string[] = [];
  let last = '';
  for (const raw of parts) {
    const part = (raw ?? '').trim();
    if (!part) continue;
    const segments = part.split(',').map((s) => s.trim()).filter(Boolean);
    const first = segments[0] ?? '';
    if (segments.length === 1 && norm(first) === last) continue;
    out.push(segments.join(', '));
    last = norm(segments[segments.length - 1] ?? '');
  }
  return out.join(', ');
}
