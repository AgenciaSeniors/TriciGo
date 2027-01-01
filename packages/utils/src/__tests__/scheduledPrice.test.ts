import { describe, expect, it } from 'vitest';
import type { FareEstimate } from '@tricigo/types';
import { scheduledForecastMessage, scheduledRidePriceMessage, canCancelScheduledPriceRise, scheduledPriceIsHigher } from '../scheduledPrice';
import { cancelPenaltyNotice } from '../cancelPenaltyNotice';
const format = (cup: number) => `${cup} CUP`;
const forecast = (values: Partial<FareEstimate>) => ({ is_forecast: true, forecast_source: 'forecast', estimated_fare_cup: 2000,
  surge_multiplier: 1, forecast_pop: 0.4, fare_if_rain_cup: 3400, ...values }) as FareEstimate;
describe('scheduled prices (TG-90)', () => {
 it('only likely rain says a surcharge is included', () => {
  expect(scheduledForecastMessage(forecast({ forecast_pop: 0.5, surge_multiplier: 1.7 }), format)).toMatchObject({ key: 'schedule.forecast_applied', pct: 50 });
  expect(scheduledForecastMessage(forecast({ forecast_pop: 0.49 }), format)).toMatchObject({ key: 'schedule.forecast_possible', price: '3400 CUP' });
  expect(scheduledForecastMessage(forecast({ forecast_pop: 0.3 }), format)?.key).toBe('schedule.forecast_possible');
  expect(scheduledForecastMessage(forecast({ forecast_pop: 0.299 }), format)).toBeNull();
 });
 it('missing forecasts, including days six and seven, say so', () => {
  expect(scheduledForecastMessage(forecast({ forecast_source: 'none', forecast_pop: undefined }), format)?.key).toBe('schedule.forecast_none');
  expect(scheduledForecastMessage(forecast({ is_forecast: false }), format)).toBeNull();
 });
 it('keeps the payable booking price and later shows the new and old prices', () => {
  expect(scheduledRidePriceMessage({ is_scheduled: true, estimated_fare_cup: 2000, discount_amount_cup: 200 }, format))
   .toMatchObject({ key: 'schedule.estimated_price', price: '1800 CUP' });
  expect(scheduledRidePriceMessage({ is_scheduled: true, scheduled_quoted_fare_cup: 1800, scheduled_repriced_fare_cup: 3060, estimated_fare_cup: 3400, discount_amount_cup: 340 }, format))
   .toMatchObject({ key: 'schedule.updated_price', price: '3060 CUP', previous: '1800 CUP' });
  expect(scheduledRidePriceMessage({ is_scheduled: true, scheduled_quoted_fare_cup: 1800, scheduled_repriced_fare_cup: 1800, estimated_fare_cup: 2000, discount_amount_cup: 200 }, format)?.key).toBe('schedule.final_price');
 });
 it('shows a later rider raise in the current payable price while preserving the booking price', () => {
  expect(scheduledRidePriceMessage({ is_scheduled: true, scheduled_quoted_fare_cup: 1800,
   scheduled_repriced_fare_cup: 3060, estimated_fare_cup: 4000, discount_amount_cup: 400 }, format))
   .toMatchObject({ key: 'schedule.updated_price', price: '3600 CUP', previous: '1800 CUP' });
 });
 it('a cheaper vehicle chosen later keeps the right to cancel, and the price is no longer said to be higher', () => {
  const ride = { is_scheduled: true, status: 'accepted' as const, pickup_at: null, scheduled_quoted_fare_cup: 2000, scheduled_repriced_fare_cup: 3400, scheduled_price_rose: true, estimated_fare_cup: 3400, discount_amount_cup: 0 };
  expect(scheduledPriceIsHigher(ride)).toBe(true);
  expect(canCancelScheduledPriceRise({ ...ride, estimated_fare_cup: 1500 })).toBe(true);
  expect(scheduledPriceIsHigher({ ...ride, estimated_fare_cup: 1500 })).toBe(false);
  expect(scheduledPriceIsHigher({ ...ride, discount_amount_cup: 1400 })).toBe(false);
 });
 it('only a server-confirmed rise before pickup establishes the cancellation right', () => {
  const ride = { is_scheduled: true, status: 'accepted' as const, scheduled_price_rose: true };
  expect(canCancelScheduledPriceRise(ride)).toBe(true);
  expect(canCancelScheduledPriceRise({ ...ride, scheduled_price_rose: false })).toBe(false);
  expect(canCancelScheduledPriceRise({ ...ride, pickup_at: '2026-12-27T00:00:00Z' })).toBe(false);
  expect(canCancelScheduledPriceRise({ ...ride, status: 'in_progress' })).toBe(false);
  expect(cancelPenaltyNotice({ reason: null, scheduledPriceRise: true, ratingImpact: null, previewLoading: true })).toBe('none');
 });
});
