// ============================================================
// TriciGo — Enumerations
// Central enum definitions for the entire domain model
// ============================================================

export type UserRole = 'customer' | 'driver' | 'admin' | 'super_admin' | 'marketing' | 'operator';

export type DriverStatus =
  | 'pending_verification'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'suspended';

export type RideStatus =
  | 'searching'
  | 'accepted'
  | 'driver_en_route'
  | 'arrived_at_pickup'
  | 'in_progress'
  | 'arrived_at_destination'
  | 'completed'
  | 'canceled'
  | 'disputed';

// 'tropipay' deprecated — kept for historical DB rows only
export type PaymentMethod = 'tricicoin' | 'cash' | 'mixed' | 'stripe' | 'tropipay' | 'corporate';

export type PaymentStatus = 'not_applicable' | 'pending' | 'created' | 'paid' | 'failed';

/** 'bicicleta' only does deliveries (TG-4). A bicimoto is registered as 'moto'. */
export type VehicleType = 'triciclo' | 'moto' | 'auto' | 'confort' | 'bicicleta';

export type ServiceTypeSlug =
  | 'triciclo_basico'
  | 'triciclo_premium'
  | 'triciclo_cargo'
  | 'moto_standard'
  | 'moto_deportiva'
  | 'auto_standard'
  | 'auto_confort'
  | 'bicicleta_envio'
  | 'mensajeria';

export type RideMode = 'passenger' | 'cargo';

export type PackageCategory = 'documentos' | 'comida' | 'paquete_pequeno' | 'paquete_grande' | 'fragil';

export const PACKAGE_CATEGORIES: PackageCategory[] = [
  'documentos', 'comida', 'paquete_pequeno', 'paquete_grande', 'fragil',
];

export type WalletAccountType =
  | 'customer_cash'
  | 'driver_cash'
  | 'driver_hold'
  | 'driver_quota'
  | 'platform_revenue'
  | 'platform_promotions'
  | 'corporate_cash'
  // The live single-wallet driver balance (00300/00340). Present in the
  // prod wallet_account_type enum; was missing here, which forced callers
  // like AdjustWalletModal to redeclare a local type to name it.
  | 'tricicoin';

export type LedgerEntryType =
  | 'recharge'
  | 'ride_payment'
  | 'ride_hold'
  | 'ride_hold_release'
  | 'commission'
  | 'insurance_premium'
  | 'refund'
  | 'quota_deduction'
  | 'quota_recharge'
  | 'transfer_in'
  | 'transfer_out'
  | 'promo_credit'
  | 'redemption'
  | 'adjustment'
  // USD-anchor daily revaluation (migs 00442-00444). Posts a double-entry txn
  // on the user wallet vs platform_fx_reserve; displayed as "Ajuste por tipo
  // de cambio" and included under the "Ajustes" wallet filter.
  | 'fx_revaluation';

export type LedgerTransactionStatus =
  | 'pending'
  | 'posted'
  | 'archived'
  | 'reversed';

export type IncidentType =
  | 'sos'
  | 'safety_concern'
  | 'payment_dispute'
  | 'vehicle_issue'
  | 'driver_behavior'
  | 'passenger_behavior'
  | 'review_abuse';

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export type IncidentStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export type DocumentType =
  | 'national_id'
  | 'drivers_license'
  | 'vehicle_registration'
  | 'selfie'
  | 'vehicle_photo'
  | 'operating_license';

export type PromotionType =
  | 'percentage_discount'
  | 'fixed_discount'
  | 'bonus_credit';

export type ReferralStatus = 'pending' | 'rewarded' | 'invalidated';

export type ZoneType = 'operational' | 'surge' | 'restricted';

// Bugfix: 'pt' was missing even though packages/i18n ships Portuguese
// translations and edit.tsx/settings.tsx already surface the option to
// users. The downstream `edit.tsx` LANGUAGES array and `toggleLanguage`
// cycle in settings.tsx both include 'pt', so the type had a real
// mismatch with the UI.
export type Language = 'es' | 'en' | 'pt';

export type UserLevel = 'bronce' | 'plata' | 'oro' | 'platino' | 'diamante';

export type PricingSnapshotType = 'estimate' | 'final';
