import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

export interface WeatherPoint { name: string; lat: number; lng: number }
export interface ServiceArea { slug: string; weather_points: WeatherPoint[] }

/** Private, service-owned samples and active areas come from the same rule as the RPCs. */
export async function readServiceAreas(client: SupabaseClient): Promise<ServiceArea[]> {
  const { data, error } = await client.from('service_areas').select('slug, weather_points').eq('active', true).order('sort_order');
  if (error || !data?.length) throw new Error('Service areas unavailable');
  return data as ServiceArea[];
}
