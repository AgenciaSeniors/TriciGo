import { stripAccents } from './fuzzyMatch';

const norm = (s: string) => stripAccents(s.toLowerCase()).replace(/\s+/g, ' ').trim();

/**
 * Join address parts ("Calle 129 …, Reparto Reynold García, Matanzas",
 * municipality, province) with ", ", trimming every segment and skipping a
 * segment that repeats the one right before it.
 *
 * Imported POI addresses often already end with their city, and a
 * provincial capital has the same municipality and province name, so a
 * plain join showed "…, Matanzas, Matanzas, Matanzas" (QA R6-02). The
 * repetition can also come inside the address itself ("Calle X, Matanzas,
 * Matanzas"), so the parts are split on commas and compared segment by
 * segment. The comparison ignores case and accents. A segment that only
 * CONTAINS the previous one ("La Habana Vieja" before "La Habana") is kept,
 * and so is a repetition that is not consecutive.
 */
export function joinAddressParts(...parts: Array<string | null | undefined>): string {
  const out: string[] = [];
  let last = '';
  for (const raw of parts) {
    for (const piece of (raw ?? '').split(',')) {
      const segment = piece.trim();
      if (!segment) continue;
      const key = norm(segment);
      if (key === last) continue;
      out.push(segment);
      last = key;
    }
  }
  return out.join(', ');
}
