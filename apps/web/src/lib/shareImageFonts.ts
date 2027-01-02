import { readFileSync } from 'fs';
import { join } from 'path';

// The font of the share images (app/opengraph-image.tsx, the blog card and the
// code links). next/og draws with its own single-weight font unless it gets
// the files, so the titles came out neither in the site's font nor bold.
// They live in public/, next to the wordmark those images read, because the
// deploy copies that folder. Cut by scripts/web-fonts/cut-inter.sh.
const WEIGHTS = [500, 800] as const;

export interface ShareImageFont {
  name: 'Inter';
  data: Buffer;
  weight: (typeof WEIGHTS)[number];
  style: 'normal';
}

let loaded: ShareImageFont[] | undefined;

export function shareImageFonts(): ShareImageFont[] {
  loaded ??= WEIGHTS.map((weight) => ({
    name: 'Inter',
    data: readFileSync(join(process.cwd(), 'public', 'share-fonts', `Inter-${weight}.ttf`)),
    weight,
    style: 'normal',
  }));
  return loaded;
}
