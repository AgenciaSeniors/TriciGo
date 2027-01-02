// Where TriciGo works today (TG-124). Decided by the owner on 2026-12-18, from
// production counts of 19/09 to 17/12: the 40 completed rides without test
// accounts all started in La Habana, 507 of 529 approved drivers with a recent
// position are in La Habana, and the rest of Cuba had 15 requests and none
// completed. The web says that and never claims a province has service.
// Pinned by __tests__/coverageClaims.test.tsx.

export const HAVANA_PROVINCE_SLUG = 'la-habana';

/** The one coverage line the web and the panel use. */
export const COVERAGE_LINE = 'Hoy funcionamos sobre todo en La Habana.';

/** Anchor of the coverage explanation on /transporte. */
export const COVERAGE_ANCHOR = 'donde-funciona';
export const COVERAGE_PATH = `/transporte#${COVERAGE_ANCHOR}`;

/** Cuba's division, with the special municipality counted apart. */
export const CUBA_DIVISION = '15 provincias y el municipio especial Isla de la Juventud';

/** The note under the heading of a province or city page. */
export function coverageNote(provinceSlug: string, place: string): string {
  if (provinceSlug === HAVANA_PROVINCE_SLUG) {
    return `${COVERAGE_LINE} Abre la app para ver los conductores cerca de ti antes de pedir.`;
  }
  return `${COVERAGE_LINE} En ${place} el servicio está empezando y depende de que haya conductores cerca. Descarga la app y mira si hay conductores en tu zona antes de pedir.`;
}
