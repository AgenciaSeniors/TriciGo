// ============================================================
// TriciGo — Pricing, Zone & Service Configuration Types
//
// Currency: 1 TRC = 1 CUP. All fares stored in whole units.
// USD conversion via eltoque exchange rate.
// ============================================================

import type { ServiceTypeSlug, ZoneType } from './enums';

export interface GeoJSONPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface GeoJSONMultiPolygon {
  type: 'MultiPolygon';
  coordinates: number[][][][];
}

export interface Zone {
  id: string;
  name: string;
  type: ZoneType;
  /** geography(MultiPolygon) since 00725 (the airport is three circles); older rows were Polygons. */
  boundary: GeoJSONPolygon | GeoJSONMultiPolygon;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PricingRule {
  id: string;
  /** The moto band a bicycle band is copied from (00780). Null for every other band. */
  derived_from?: string | null;
  zone_id: string | null;
  service_type: ServiceTypeSlug;
  /** Base fare in CUP/TRC whole units */
  base_fare_cup: number;
  /** Rate per km in CUP/TRC whole units */
  per_km_rate_cup: number;
  /** Rate per minute in CUP/TRC whole units */
  per_minute_rate_cup: number;
  /** Minimum fare in CUP/TRC whole units */
  min_fare_cup: number;
  /** Waiting at the pickup, CUP per minute. Null: the band uses the service's rate. */
  per_wait_minute_rate_cup?: number | null;
  /**
   * USD anchors (source of truth, migration 00441). The *_cup columns above
   * are derived = ROUND(usd * current_rate) and auto-refresh on every FX rate
   * change. Optional because they may be absent until the migration runs.
   */
  base_fare_usd?: number | null;
  per_km_rate_usd?: number | null;
  per_minute_rate_usd?: number | null;
  min_fare_usd?: number | null;
  /** Time window for time-based pricing (HH:MM format) */
  time_window_start: string | null;
  time_window_end: string | null;
  /** Days of week (0=Sun, 6=Sat) */
  day_of_week: number[] | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ServiceTypeConfig {
  id: string;
  slug: ServiceTypeSlug;
  name_es: string;
  name_en: string;
  /** Default base fare in CUP/TRC whole units */
  base_fare_cup: number;
  /** Default per km rate in CUP/TRC whole units */
  per_km_rate_cup: number;
  /** Default per minute rate in CUP/TRC whole units */
  per_minute_rate_cup: number;
  /** Default minimum fare in CUP/TRC whole units */
  min_fare_cup: number;
  max_passengers: number;
  icon_name: string;
  is_active: boolean;
  /** Rate per minute of wait time after free period (CUP/TRC) */
  per_wait_minute_rate_cup: number;
  /** Free wait time in minutes before charges begin */
  free_wait_minutes: number;
  /**
   * USD anchors (source of truth, migration 00441). The *_cup columns are
   * derived = ROUND(usd * current_rate) and auto-refresh on every FX rate
   * change. Optional because they may be absent until the migration runs.
   */
  base_fare_usd?: number | null;
  per_km_rate_usd?: number | null;
  per_minute_rate_usd?: number | null;
  min_fare_usd?: number | null;
  per_wait_minute_rate_usd?: number | null;
  created_at: string;
  updated_at: string;
}

// Only weather can move fares now (zone + demand surge were removed).
export type SurgeType = 'none' | 'weather';

/** TG-89: the vehicle may not use a stretch of the car's route (the bay tunnel). */
export interface VehicleRouteNotice {
  /** 'avoided': the route goes round it. 'unavoidable': no other route came, this is the car's. */
  status: 'avoided' | 'unavoidable';
  /** Proper name of the first stretch, shown as it is in every language ("Túnel de la bahía"). */
  place: string;
}

/** Fare estimate returned to the client before ride request */
export interface FareEstimate {
  /** TG-90: a scheduled quote remains an estimate until the search opens. */
  is_forecast?: boolean;
  forecast_source?: 'forecast' | 'none';
  forecast_pop?: number;
  forecast_condition?: string;
  fare_if_clear_cup?: number;
  /** Possible-rain advisory at 30% to below 50%; not part of the quoted fare. */
  fare_if_rain_cup?: number;
  service_type: ServiceTypeSlug;
  /** Fare in CUP/TRC whole units (1 TRC = 1 CUP) */
  estimated_fare_cup: number;
  /** Fare in TRC whole units (same as CUP since 1:1) */
  estimated_fare_trc: number;
  /** Fare in USD (derived from exchange rate). Optional for Cuba-only MVP. */
  estimated_fare_usd?: number;
  estimated_distance_m: number;
  estimated_duration_s: number;
  surge_multiplier: number;
  surge_type: SurgeType;
  pricing_rule_id: string;
  /** Effective per-km rate used (CUP/TRC whole units) */
  per_km_rate_cup: number;
  /** Effective base fare used (CUP/TRC whole units) */
  base_fare_cup: number;
  /** Effective per-minute rate used (CUP/TRC whole units) */
  per_minute_rate_cup: number;
  /** Whether minimum fare was applied (raw calc was below min) */
  min_fare_applied: boolean;
  /** Effective min fare floor used (CUP/TRC whole units). When the
   *  pricing rule defines a min_fare it overrides the service default.
   *  Snapshoteado al crear el ride en `ride_pricing_snapshots.min_fare`
   *  para que `complete_ride_and_pay` use el mismo floor al cobrar. */
  min_fare_cup?: number;
  /** Confirmed display rate, or null when unavailable. CUP/TRC pricing does not depend on FX. */
  exchange_rate_usd_cup: number | null;
  /** Part of estimated_fare_cup that prices the stops (00633): the detour
   *  surcharge the server adds when the stops are inserted. 0 without stops.
   *  createRide inserts estimated_fare_cup minus this, so the server's
   *  surcharge is not charged twice. */
  stops_surcharge_cup?: number;
  /** Minimum expected fare in CUP/TRC (considering traffic variance) */
  fare_range_min_cup: number;
  /** Maximum expected fare in CUP/TRC (considering traffic + surge) */
  fare_range_max_cup: number;
  /** Minimum expected fare in TRC (same as CUP) */
  fare_range_min_trc: number;
  /** Maximum expected fare in TRC (same as CUP) */
  fare_range_max_trc: number;
  /** Minimum expected fare in USD. Optional for Cuba-only MVP. */
  fare_range_min_usd?: number;
  /** Maximum expected fare in USD. Optional for Cuba-only MVP. */
  fare_range_max_usd?: number;
  /** Insurance premium in CUP/TRC (if insurance available) */
  insurance_premium_cup?: number;
  /** Insurance premium in TRC (same as CUP) */
  insurance_premium_trc?: number;
  /** Insurance premium in USD */
  insurance_premium_usd?: number;
  /** Whether trip insurance is available for this service type */
  insurance_available?: boolean;
  /** Insurance coverage description (localized) */
  insurance_coverage_desc?: string;
  /** Zone minimum that applied to this route (00725: the airport), CUP/TRC whole units.
   *  Absent when no zone minimum applies or the server does not have zones yet. */
  zone_min_fare_cup?: number;
  /** Name of that zone, for the note under the price ("Aeropuerto José Martí"). */
  pricing_zone_name?: string;
  /** TG-89: present only when the vehicle may not use a stretch of the car's route. */
  vehicle_route?: VehicleRouteNotice;
  /**
   * TG-89: the trip this quote is of and the route its distance came from, always: null when there
   * was none and it is a straight line. The booking's map draws this one, never another it asks for
   * (routeOfQuote, @tricigo/api).
   */
  quoted_route: {
    trip: string;
    route: { coordinates: [number, number][]; distance_m: number; duration_s: number; vehicle_route?: VehicleRouteNotice } | null;
  };
  /** The time band this fare was priced with, "HH:MM" on Cuba's clock. Only to say it. */
  pricing_band?: { from: string; to: string };
  /** What waiting at the pickup costs in this band. Only to say it: the server charges it at the
   *  end. Absent when waiting is not charged. */
  wait_terms?: FareWaitTerms;
  /** The same quote for a delivery, which keeps its vehicle's price (00725). Present only
   *  when a zone minimum lifted this passenger quote; read it with estimateForRideMode. */
  delivery_estimate?: FareEstimate;
}

/** The wait rules of a service in a time band (_wait_charge_for, 00660). */
export interface FareWaitTerms {
  free_minutes: number;
  /** CUP per whole minute after the free ones. */
  per_minute_cup: number;
  /** Most minutes charged. Null when the limit could not be read. */
  max_minutes: number | null;
}

/** A row of get_zone_fare_minimums (00725): the zone minimum of one service for a route. */
export interface ZoneFareMinimum {
  service_type: string;
  min_fare_cup: number;
  zone_name: string;
}

export interface TripInsuranceConfig {
  id: string;
  service_type: ServiceTypeSlug;
  /** Premium as a fraction of the fare (0.05 = 5%) */
  premium_pct: number;
  /** Minimum premium in CUP/TRC (even for very short rides) */
  min_premium_cup: number;
  /** Maximum coverage amount in CUP/TRC */
  max_coverage_cup: number;
  coverage_description_es: string;
  coverage_description_en: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface FeatureFlag {
  id: string;
  key: string;
  value: boolean;
  description: string;
  updated_at: string;
}
