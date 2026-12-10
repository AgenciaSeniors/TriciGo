/**
 * The facts of a delivery's package, for the offer card (TG-9 point 10).
 *
 * In the order a driver weighs them before accepting: what it is, how heavy,
 * how big. A fact the sender did not give is left out; a weight of 0 or less
 * is not a weight.
 */
import type { OfferPackage } from '@tricigo/api';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function formatPackageWeight(kg: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(kg);
}

export function offerPackageFacts(pkg: OfferPackage, t: Translate, locale: string): string[] {
  const facts: string[] = [];
  if (pkg.package_category) {
    facts.push(t(`driver:delivery.cat_${pkg.package_category}`, { defaultValue: pkg.package_category }));
  }
  if (pkg.estimated_weight_kg != null && pkg.estimated_weight_kg > 0) {
    facts.push(t('driver:delivery.weight_kg', { weight: formatPackageWeight(pkg.estimated_weight_kg, locale) }));
  }
  const { package_length_cm: length, package_width_cm: width, package_height_cm: height } = pkg;
  if (length && width && height) {
    facts.push(t('driver:delivery.measures_cm', { length, width, height }));
  }
  return facts;
}
