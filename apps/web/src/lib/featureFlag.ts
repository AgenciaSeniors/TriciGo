import { getSupabaseClient } from '@tricigo/api';

/**
 * A feature switch, for a page that is only about that feature. It throws when
 * it cannot be read: useFeatureFlag answers "off" then, and the page said
 * "Próximamente" about something that already works (TG-17).
 */
export async function readFeatureFlag(key: string): Promise<boolean> {
  const { data, error } = await getSupabaseClient().from('feature_flags').select('value').eq('key', key).maybeSingle();
  if (error) throw error;
  const value = (data as { value?: unknown } | null)?.value;
  return value === true || value === 'true';
}
