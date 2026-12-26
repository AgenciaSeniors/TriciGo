/**
 * What only the person who travels can read (TG-10): "tu conductor", "En camino a recogerte",
 * "¿Llegaste a tu destino?", "Sigue mi viaje". Whoever booked the ride for someone else must not
 * find any of it. Used on the screens (trackGuestRide) and on the locale files (guestRideTexts).
 */
export const TRAVELER_WORDS: Record<'es' | 'en' | 'pt', RegExp> = {
  es: /(?<!\p{L})(?:(?:tu|mi) (?:conductor|chofer|destino|recogida|punto de recogida|viaje)(?!\p{L})|recoger(?:te|nos)|te (?:espera|está|recoge|busca|lleva|deja)|llegaste|llegué|estás llegando|viajaste|(?:no|sí,) lo ve[so](?!\p{L}))/iu,
  en: /\b(?:(?:your|my) (?:driver(?! balance)|destination|pickup|ride|trip)\b|pick(?:ing)? you up|waiting for you\b|did you (?:arrive|reach)|i(?:'ve| have)? arrived|you(?: are|'re) arriving|you have(?: not)? arrived|yes, i'm here|(?:i|you) (?:don't |can |can't |cannot )?see them)/i,
  pt: /(?<!\p{L})(?:(?:seu|meu) (?:motorista|destino|embarque|ponto de embarque)(?!\p{L})|(?:sua|minha) (?:viagem|corrida)(?!\p{L})|buscar você|buscá-lo|te buscar|esperando você|você (?:já |ainda não )?(?:chegou|viajou)|você está chegando|cheguei|estou vendo|não o vê)/iu,
};

/**
 * The texts under `root` that only whoever travels can read, accessible names and hints included.
 * One by one: screenText() joins them, and "your driver10%" is no longer a word.
 */
export function travelerTexts(lng: 'es' | 'en' | 'pt', root: Element = document.body): string[] {
  const found: string[] = [];
  const read = (text: string | null) => { if (text && TRAVELER_WORDS[lng].test(text)) found.push(text); };
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const name of ['aria-label', 'placeholder', 'title', 'alt']) read(el.getAttribute(name));
    for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE) read(node.nodeValue);
  }
  return found;
}
