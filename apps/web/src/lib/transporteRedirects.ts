import { AIRPORT } from './airport-routes';
import { getAllCityParams } from './cities';
import { getAllProvinceSlugs } from './coverage';

// Next compares a rule with the address as it was sent, before decoding it, and
// any character can come percent-encoded: /transporte/%6Ca%5Fhabana.
const percentEncoded = (char: string) => `%${char.charCodeAt(0).toString(16)}`;

/** Matches the path with each character encoded or not, and any of `dashes` at each "-". */
function anySpelling(path: string, dashes: string): string {
  return [...path]
    .map((char) => {
      if (char === '/') return char;
      const options = char === '-' ? [...dashes] : [char];
      return `(?:${options.flatMap((option) => [option, percentEncoded(option)]).join('|')})`;
    })
    .join('');
}

/**
 * Sends every other spelling of the page's address to it. The (?!…) keeps the
 * address itself out, or it would redirect to itself.
 */
function toItsAddress(path: string, dashes: string) {
  return {
    source: `/transporte/:other((?!${path}$)${anySpelling(path, dashes)})`,
    destination: `/transporte/${path}`,
    permanent: true,
  };
}

/**
 * The other spellings of a /transporte address, for next.config.ts (TG-16).
 *
 * The pages look a province or a city up with "-" turned into "_", so they also
 * showed it at /transporte/la_habana and at any mix of the two. They now answer
 * only to the address in their generateStaticParams() (dynamicParams = false),
 * and these rules send the rest there, one per page.
 *
 * The airport pages never took "_". Their index needs a rule for its encoded
 * address, though: Next decodes it, finds that page, looks for it again with the
 * address as it came, gets [provincia], and goes round until it answers 500.
 */
export function transporteRedirects() {
  const places = [...getAllProvinceSlugs(), ...getAllCityParams().map(({ provincia, ciudad }) => `${provincia}/${ciudad}`)];
  return [
    ...places.filter((path) => path.includes('-')).map((path) => toItsAddress(path, '-_')),
    toItsAddress(AIRPORT.hubPath.replace('/transporte/', ''), '-'),
  ];
}
