// ============================================================
// TriciGo — Delivery Utilities
// Shared helpers for delivery/mensajería feature.
// ============================================================

import type { VehicleType, ServiceTypeSlug, PackageCategory } from '@tricigo/types';

// ── Map vehicle type to its default service type slug ──
// Mensajería offers moto / triciclo / auto / confort, and bicycles (TG-4), whose
// slug only exists for deliveries and is priced 20 % below the moto.
// 'confort' maps to the auto_confort service slug, so a confort delivery is
// priced at confort rates. Since 00650 dispatch offers auto_confort only to
// confort drivers (an auto_standard delivery still goes to auto and confort),
// always among the ones that accept cargo.
const VEHICLE_TO_SLUG: Record<VehicleType, ServiceTypeSlug> = {
  moto: 'moto_standard',
  triciclo: 'triciclo_basico',
  auto: 'auto_standard',
  confort: 'auto_confort',
  bicicleta: 'bicicleta_envio',
};

export function deliveryVehicleToSlug(type: VehicleType): ServiceTypeSlug {
  return VEHICLE_TO_SLUG[type];
}

// ── Is this ride carrying a package? ──
// `ride_mode` is the authority: a delivery is stored with the chosen VEHICLE's
// slug (moto_standard / triciclo_basico / auto_standard / auto_confort) plus
// ride_mode='cargo'. Checking service_type alone silently never matches — that
// is what made the driver's cargo badge invisible while the delivery card right
// above it rendered fine.
//
// 'triciclo_cargo' is kept as a second signal: it is a real service slug in the
// enum (a cargo-only tricycle), distinct from a mensajería order.
//
// Shared so the offer card and the active-trip view cannot drift apart again.
export function isCargoRide(
  ride: { ride_mode?: string | null; service_type?: string | null } | null | undefined,
): boolean {
  if (!ride) return false;
  return ride.ride_mode === 'cargo' || ride.service_type === 'triciclo_cargo';
}

/**
 * What the server counts as a delivery when it decides which offers a "Solo mensajería" driver
 * keeps (00781, _ride_refused_by_mode): ride_mode cargo, or a mensajería order. Not isCargoRide,
 * which also reads triciclo_cargo: the app would keep offers the server took back, and drop some
 * it kept.
 */
export function isDeliveryForCargoOnly(
  ride: { ride_mode?: string | null; service_type?: string | null } | null | undefined,
): boolean {
  if (!ride) return false;
  return ride.ride_mode === 'cargo' || ride.service_type === 'mensajeria';
}

// ── Package specs for compatibility checking ──
export interface PackageSpecs {
  weightKg?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  category?: PackageCategory;
}

export interface VehicleCargoCapabilities {
  type: VehicleType;
  maxWeightKg: number | null;
  maxLengthCm: number | null;
  maxWidthCm: number | null;
  maxHeightCm: number | null;
  acceptedCategories: PackageCategory[];
  availableCount: number;
}

export interface CompatibilityResult {
  compatible: boolean;
  reason?: string;
}

// A package limit is checked the way dispatch checks it (find_best_drivers,
// 00524): a vehicle that declares no limit for something the package states
// is skipped. The caps of a type are the largest limit among its vehicles, so
// a null there means no vehicle of the type declares it, and none would be
// offered the delivery.
function exceeds(value: number | undefined, max: number | null): boolean {
  if (!value) return false;
  return max == null || value > max;
}

export function isPackageCompatible(
  pkg: PackageSpecs,
  caps: VehicleCargoCapabilities,
): CompatibilityResult {
  // No active vehicle of this type accepts cargo
  if (caps.availableCount === 0) {
    return { compatible: false, reason: 'no_vehicles_available' };
  }

  if (exceeds(pkg.weightKg, caps.maxWeightKg)) {
    return { compatible: false, reason: 'exceeds_weight' };
  }
  if (exceeds(pkg.lengthCm, caps.maxLengthCm)) {
    return { compatible: false, reason: 'exceeds_length' };
  }
  if (exceeds(pkg.widthCm, caps.maxWidthCm)) {
    return { compatible: false, reason: 'exceeds_width' };
  }
  if (exceeds(pkg.heightCm, caps.maxHeightCm)) {
    return { compatible: false, reason: 'exceeds_height' };
  }

  if (pkg.category && !caps.acceptedCategories.includes(pkg.category)) {
    return { compatible: false, reason: 'category_not_accepted' };
  }

  return { compatible: true };
}

// ── The delivery vehicle picker (rider app and web) ──
/** The most a bicycle may carry (TG-4). The server refuses more (00780). */
export const BICYCLE_MAX_WEIGHT_KG = 15;

/**
 * The vehicles mensajería always offers, in the order both pickers show them.
 * The bicycle goes before them when deliveryVehicleOptions is asked for it.
 */
export const DELIVERY_VEHICLE_TYPES: readonly VehicleType[] = ['moto', 'triciclo', 'auto', 'confort'];

/**
 * The vehicle types dispatch offers each delivery choice to, as
 * _vehicle_types_for_service decides for its service slug (00669; Confort only
 * to Confort since 00650). Auto (auto_standard) goes to auto and confort.
 * Keep it in step with that function.
 */
export const DELIVERY_DISPATCH_POOL: Readonly<Record<VehicleType, readonly VehicleType[]>> = {
  moto: ['moto'],
  triciclo: ['triciclo'],
  auto: ['auto', 'confort'],
  confort: ['confort'],
  bicicleta: ['bicicleta'],
};

export interface DeliveryVehicleOption {
  type: VehicleType;
  compatibility: CompatibilityResult;
}

/**
 * Which delivery vehicles can take this package, from the per-type caps of
 * get_cargo_vehicle_caps (deliveryService.getCargoVehicleCaps).
 *
 * `caps` null means they are not known: still loading, or the read failed.
 * Then nothing is blocked. Dispatch filters on the server anyway, and a read
 * that failed once must not keep the rider from sending anything (the rider
 * app greyed out all four for the rest of the session).
 *
 * A type missing from a loaded list has no active vehicle that accepts cargo.
 *
 * Each choice is checked against the vehicles dispatch offers it to
 * (DELIVERY_DISPATCH_POOL): an Auto delivery can be carried by a Confort, so it
 * is open when either fits. When none fits, the reason is the first vehicle's
 * of the pool that exists (the chosen type's own first).
 *
 * `includeBicycle`: whether this account can order a bicycle delivery yet
 * (platform_config.bicicleta_public, or a test account). Its 15 kg limit is
 * fixed, so it holds even with unknown caps.
 */
export function deliveryVehicleOptions(
  caps: readonly VehicleCargoCapabilities[] | null,
  pkg: PackageSpecs,
  { includeBicycle = false }: { includeBicycle?: boolean } = {},
): DeliveryVehicleOption[] {
  const types: readonly VehicleType[] = includeBicycle ? ['bicicleta', ...DELIVERY_VEHICLE_TYPES] : DELIVERY_VEHICLE_TYPES;
  return types.map((type) => {
    // The server refuses a bicycle delivery without a weight (00780): the limit needs one.
    if (type === 'bicicleta' && !pkg.weightKg) {
      return { type, compatibility: { compatible: false, reason: 'weight_required' } };
    }
    if (type === 'bicicleta' && exceeds(pkg.weightKg, BICYCLE_MAX_WEIGHT_KG)) {
      return { type, compatibility: { compatible: false, reason: 'exceeds_weight' } };
    }
    if (caps == null) return { type, compatibility: { compatible: true } };
    let refusal: CompatibilityResult | null = null;
    for (const poolType of DELIVERY_DISPATCH_POOL[type]) {
      const typeCaps = caps.find((c) => c.type === poolType);
      if (!typeCaps) continue;
      const result = isPackageCompatible(pkg, typeCaps);
      if (result.compatible) return { type, compatibility: result };
      refusal ??= result;
    }
    return { type, compatibility: refusal ?? { compatible: false, reason: 'no_vehicles_available' } };
  });
}

// ── Category labels for i18n ──
export const PACKAGE_CATEGORY_LABELS: Record<PackageCategory, { es: string; en: string; pt: string }> = {
  documentos: { es: 'Documentos', en: 'Documents', pt: 'Documentos' },
  comida: { es: 'Comida', en: 'Food', pt: 'Comida' },
  paquete_pequeno: { es: 'Paquete pequeño', en: 'Small package', pt: 'Pacote pequeno' },
  paquete_grande: { es: 'Paquete grande', en: 'Large package', pt: 'Pacote grande' },
  fragil: { es: 'Frágil', en: 'Fragile', pt: 'Frágil' },
};

// ── Incompatibility reason labels ──
export const INCOMPATIBILITY_REASON_LABELS: Record<string, { es: string; en: string; pt: string }> = {
  no_vehicles_available: { es: 'Sin vehículos disponibles', en: 'No vehicles available', pt: 'Sem veículos disponíveis' },
  exceeds_weight: { es: 'Excede peso máximo', en: 'Exceeds max weight', pt: 'Excede peso máximo' },
  exceeds_length: { es: 'Excede largo máximo', en: 'Exceeds max length', pt: 'Excede comprimento máximo' },
  exceeds_width: { es: 'Excede ancho máximo', en: 'Exceeds max width', pt: 'Excede largura máxima' },
  exceeds_height: { es: 'Excede alto máximo', en: 'Exceeds max height', pt: 'Excede altura máxima' },
  weight_required: { es: 'Indica el peso del paquete', en: 'Enter the package weight', pt: 'Informe o peso do pacote' },
  category_not_accepted: { es: 'Categoría no aceptada', en: 'Category not accepted', pt: 'Categoria não aceita' },
};
