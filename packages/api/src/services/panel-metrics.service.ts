import { havanaDayRangeUtc, havanaHourOf, provinceIsoFromValue, utcIsoToHavanaLocal } from '@tricigo/utils';
import { getSupabaseClient } from '../client';
import { serverNowMs } from '../serverClock';
import { AppError } from '../errors';
import { PICKUP_PROVINCE_UNKNOWN } from './campaign.service';
import { missingTestAccountColumn } from './_test-accounts';

export type MetricPeriodSelection = 1 | 7 | 30 | 90 | 'last-week';
export interface MetricPeriodBounds {
  selection: MetricPeriodSelection;
  asOf: string;
  start: string;
  end: string;
  startDay: string;
  /** Last included calendar date. */
  endDay: string;
  days: number;
}

/** Advance date labels, never an elapsed duration or the browser's local calendar. */
export function shiftHavanaDate(day: string, delta: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function panelMetricPeriod(selection: MetricPeriodSelection = 30, now = serverNowMs()): MetricPeriodBounds {
  const today = utcIsoToHavanaLocal(new Date(now).toISOString()).slice(0, 10);
  let endDay = today;
  let days: number;
  if (selection === 'last-week') {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    const monday = shiftHavanaDate(today, -((weekday + 6) % 7));
    endDay = shiftHavanaDate(monday, -1);
    days = 7;
  } else {
    if (![1, 7, 30, 90].includes(selection)) throw new Error('Invalid metric period');
    days = selection;
  }
  const startDay = shiftHavanaDate(endDay, 1 - days);
  return {
    selection, asOf: new Date(now).toISOString(), days, startDay, endDay,
    start: havanaDayRangeUtc(startDay).start.toISOString(),
    end: havanaDayRangeUtc(endDay).end.toISOString(),
  };
}

export interface PanelFunnel {
  period: MetricPeriodBounds;
  requests: number;
  quoted: number;
  dispatched: number;
  createdCompleted: number;
  accepted: number;
  completed: number;
  canceled: number;
  open: number;
  quotedRate: number | null;
  dispatchedRate: number | null;
  completionRate: number | null;
  comparison: 'unavailable';
}
export interface ReportRide {
  id: string;
  created_at: string;
  status: string;
  service_type: string | null;
  payment_method: string | null;
  final_fare_cup: number | null;
  estimated_fare_cup: number | null;
  pickup_address: string | null;
  dropoff_address: string | null;
  /** 00777 (TG-143): absent on the schema before 00777. */
  customer_is_test?: boolean;
  driver_is_test?: boolean;
}
export interface ReportDay { day: string; total: number; completed: number; canceled: number; revenue: number }
export interface ReportForecastDay { day: string; revenue: number }
export interface PanelReportsComplete {
  state: 'complete';
  period: MetricPeriodBounds;
  rows: ReportRide[];
  daily: ReportDay[];
  services: { service_type: string; count: number; revenue: number }[];
  payments: { payment_method: string; count: number; revenue: number }[];
  hours: { hour: number; avg_rides: number }[];
  forecast: ReportForecastDay[];
  /**
   * TG-143: true when the charts leave out test-account rides (00777 applied); false on the
   * schema before it (they include them). rows always keep every ride, marked.
   */
  testAccountsExcluded: boolean;
}
export interface PanelReportsLimited { state: 'limited'; period: MetricPeriodBounds; cap: number; total: number }
export type PanelReports = PanelReportsComplete | PanelReportsLimited;
const REPORT_CAP = 5000;
const PAGE_SIZE = 500;
// A disputed or unknown terminal status is never inferred to be an active acceptance.
const OPEN_ACCEPTANCE_STATUSES = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];
const PROJECTION = 'id,created_at,status,service_type,payment_method,final_fare_cup,estimated_fare_cup,pickup_address,dropoff_address';
const TEST_MARKS = ',customer_is_test,driver_is_test';

/** The funnel on the schema before 00777: the page says it is not available yet, never shows zeros. */
export const TEST_ACCOUNTS_UNAVAILABLE = 'TEST_ACCOUNTS_UNAVAILABLE';
const share = (part: number, total: number): number | null => total > 0 ? part * 100 / total : null;

function forecast(daily: ReportDay[]): ReportForecastDay[] {
  if (daily.length < 2 || !daily.some(day => day.total > 0)) return [];
  const n = daily.length;
  const sumX = n * (n - 1) / 2;
  const sumXX = n * (n - 1) * (2 * n - 1) / 6;
  const sumY = daily.reduce((sum, day) => sum + day.revenue, 0);
  const sumXY = daily.reduce((sum, day, i) => sum + i * day.revenue, 0);
  const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
  const intercept = (sumY - slope * sumX) / n;
  return Array.from({ length: 7 }, (_, i) => ({
    day: shiftHavanaDate(daily[n - 1]!.day, i + 1),
    revenue: Math.max(0, slope * (n + i) + intercept),
  }));
}

/** One province of the table of /reports (00880). */
export interface ProvinceReportRow {
  /** ISO code (CU-04 is Matanzas), or PICKUP_PROVINCE_UNKNOWN. */
  province: string;
  /** Rides requested in the period with their pickup there, by real customers. */
  requested: number;
  completed: number;
  /** Canceled while nobody had the ride. */
  withoutDriver: number;
  /** Drivers with that province in their profile who were online at least once; null when not known. */
  activeDrivers: number | null;
}

/** The province report on the schema before 00880: the page says it is not available yet. */
export const PROVINCE_REPORT_UNAVAILABLE = 'PROVINCE_REPORT_UNAVAILABLE';

/**
 * What admin_rides_by_province() returns, as rows: most requested first and «no province» always last,
 * also at zero, so a ride outside the 16 provinces is never left out in silence. No rows at all when
 * nobody asked for a ride nor connected. Anything that is not the expected answer throws: a number
 * that could not be read is never a zero.
 */
export function parseProvinceReport(raw: unknown): ProvinceReportRow[] {
  const report = raw as { rides?: unknown; drivers?: unknown } | null;
  if (!report || !Array.isArray(report.rides) || !(report.drivers === null || Array.isArray(report.drivers))) {
    throw new Error('Province report unavailable');
  }
  const count = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Province report unavailable');
    return value;
  };
  const driversKnown = report.drivers !== null;
  const rows = new Map<string, ProvinceReportRow>();
  const row = (province: string): ProvinceReportRow => {
    const found = rows.get(province)
      ?? { province, requested: 0, completed: 0, withoutDriver: 0, activeDrivers: driversKnown ? 0 : null };
    rows.set(province, found);
    return found;
  };
  for (const ride of report.rides as Record<string, unknown>[]) {
    if (typeof ride?.province !== 'string') throw new Error('Province report unavailable');
    const target = row(ride.province);
    target.requested += count(ride.requested);
    target.completed += count(ride.completed);
    target.withoutDriver += count(ride.without_driver);
  }
  for (const driver of (report.drivers ?? []) as Record<string, unknown>[]) {
    // The profile keeps the option the app saves ('matanzas'); none, or any other text, is not known.
    const target = row(provinceIsoFromValue(typeof driver?.province === 'string' ? driver.province : null) ?? PICKUP_PROVINCE_UNKNOWN);
    target.activeDrivers = (target.activeDrivers ?? 0) + count(driver?.active);
  }
  if (rows.size === 0 && driversKnown) return [];
  const unknown = row(PICKUP_PROVINCE_UNKNOWN);
  rows.delete(PICKUP_PROVINCE_UNKNOWN);
  return [
    ...[...rows.values()].sort((a, b) => b.requested - a.requested
      || (b.activeDrivers ?? 0) - (a.activeDrivers ?? 0) || (a.province < b.province ? -1 : 1)),
    unknown,
  ];
}

export const panelMetricsService = {
  /** Rides and active drivers of the period by province, counted by the server (00880). */
  async getProvinceReport(period: MetricPeriodBounds): Promise<ProvinceReportRow[]> {
    const { data, error } = await getSupabaseClient().rpc('admin_rides_by_province', { p_from: period.start, p_to: period.end });
    if (error) {
      if (error.code === 'PGRST202') throw new AppError('The report by province is not available yet', PROVINCE_REPORT_UNAVAILABLE, 409);
      throw error;
    }
    return parseProvinceReport(data);
  },

  /** Recorded acceptance is a separate cohort, not a later stage of today's creations. */
  async getFunnel(period: MetricPeriodBounds): Promise<PanelFunnel> {
    const client = getSupabaseClient();
    const count = (field: 'created_at' | 'accepted_at') => client.from('panel_rides')
      .select('id', { count: 'exact', head: true }).gte(field, period.start).lt(field, period.end)
      // TG-143: the funnel counts real customers only (the rule of /launch-pulse, 00621).
      .eq('customer_is_test', false);
    const results = await Promise.all([
      count('created_at'),
      count('created_at').gt('estimated_fare_cup', 0),
      count('created_at').gt('dispatch_round', 0),
      count('created_at').eq('status', 'completed'),
      count('accepted_at'),
      count('accepted_at').eq('status', 'completed'),
      count('accepted_at').eq('status', 'canceled'),
      count('accepted_at').in('status', OPEN_ACCEPTANCE_STATUSES),
    ]);
    if (results.some(result => missingTestAccountColumn(result.error as { code?: string; message?: string } | null))) {
      throw new AppError('The funnel without test accounts is not available yet', TEST_ACCOUNTS_UNAVAILABLE, 409);
    }
    const counts = results.map(result => {
      if (result.error) throw result.error;
      if (result.count == null || !Number.isInteger(result.count) || result.count < 0) throw new Error('Metric count unavailable');
      return result.count;
    });
    const [requests, quoted, dispatched, createdCompleted, accepted, completed, canceled, open] = counts as [number, number, number, number, number, number, number, number];
    if (quoted > requests || dispatched > requests || createdCompleted > requests || completed + canceled + open > accepted) {
      throw new Error('Metric counts changed during the read. Retry.');
    }
    return {
      period, requests, quoted, dispatched, createdCompleted, accepted, completed, canceled,
      open,
      quotedRate: share(quoted, requests), dispatchedRate: share(dispatched, requests),
      completionRate: share(completed, accepted), comparison: 'unavailable',
    };
  },

  /** One bounded projection for charts and export. Refuse incomplete or changing pages. */
  async getReports(period: MetricPeriodBounds): Promise<PanelReports> {
    const client = getSupabaseClient();
    const rows: ReportRide[] = [];
    let total: number | null = null;
    const seen = new Set<string>();
    // TG-143: read the test marks; on the schema before 00777 read without them (charts then include tests).
    let marks = true;
    do {
      const offset = rows.length;
      const read = (columns: string) => client.from('panel_rides')
        .select(columns, { count: 'exact' })
        .gte('created_at', period.start).lt('created_at', period.end)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
      let answer = await read(marks ? PROJECTION + TEST_MARKS : PROJECTION);
      if (marks && missingTestAccountColumn(answer.error as { code?: string; message?: string } | null)) {
        marks = false;
        answer = await read(PROJECTION);
      }
      const { data, count, error } = answer;
      if (error) throw error;
      if (count == null || !Number.isInteger(count) || count < 0 || !Array.isArray(data)) throw new Error('Report data unavailable');
      if (total !== null && count !== total) throw new Error('Report population changed during the read. Retry.');
      total = count;
      if (total > REPORT_CAP) return { state: 'limited', period, cap: REPORT_CAP, total };
      const expected = Math.min(PAGE_SIZE, total - offset);
      if (data.length !== expected) throw new Error('Incomplete report page');
      for (const row of data as unknown as ReportRide[]) {
        if (seen.has(row.id)) throw new Error('Report population changed during the read. Retry.');
        seen.add(row.id);
        rows.push(row);
      }
    } while (rows.length < total);

    const daily: ReportDay[] = Array.from({ length: period.days }, (_, i) => ({
      day: shiftHavanaDate(period.startDay, i), total: 0, completed: 0, canceled: 0, revenue: 0,
    }));
    const byDay = new Map(daily.map(day => [day.day, day]));
    const services = new Map<string, { service_type: string; count: number; revenue: number }>();
    const payments = new Map<string, { payment_method: string; count: number; revenue: number }>();
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, avg_rides: 0 }));
    for (const row of rows) {
      // TG-143: a ride whose customer is a test account is listed (marked) but not counted.
      if (row.customer_is_test === true) continue;
      const day = byDay.get(utcIsoToHavanaLocal(row.created_at).slice(0, 10));
      const hour = havanaHourOf(row.created_at);
      if (!day || hour == null) throw new Error('Report row outside its period');
      day.total++;
      hours[hour]!.avg_rides += 1 / period.days;
      if (row.status === 'canceled') day.canceled++;
      if (row.status !== 'completed') continue;
      day.completed++;
      // Missing fares are not a measured zero and must never understate a full gross total.
      if (row.final_fare_cup == null || !Number.isFinite(Number(row.final_fare_cup))) throw new Error('Completed fare unavailable');
      const fare = Number(row.final_fare_cup);
      day.revenue += fare;
      const serviceKey = row.service_type || 'unknown';
      const service = services.get(serviceKey) ?? { service_type: serviceKey, count: 0, revenue: 0 };
      service.count++; service.revenue += fare; services.set(serviceKey, service);
      const paymentKey = row.payment_method || 'unknown';
      const payment = payments.get(paymentKey) ?? { payment_method: paymentKey, count: 0, revenue: 0 };
      payment.count++; payment.revenue += fare; payments.set(paymentKey, payment);
    }
    return {
      state: 'complete', period, rows, daily, services: [...services.values()], payments: [...payments.values()], hours,
      forecast: forecast(daily), testAccountsExcluded: marks,
    };
  },
};
