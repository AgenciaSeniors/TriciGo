/**
 * Mapbox Search Box answers many Cuban POIs in English even with
 * `language=es` ("Havana, Havana Province, Cuba", "Old Havana") and adds
 * noise segments ("Pinar del Río Province, Cuba, Cuba"). This rewrites the
 * ADDRESS of a Mapbox row into the Spanish the rest of the dropdown uses.
 * Only whole comma-separated segments change; names are never touched
 * (QA R5-06).
 */
const SEGMENT_ES: Record<string, string> = {
  havana: 'La Habana',
  'old havana': 'La Habana Vieja',
  'central havana': 'Centro Habana',
  'east havana': 'Habana del Este',
  'isle of youth': 'Isla de la Juventud',
};

function foldKey(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function localizeMapboxAddress(address: string | null | undefined): string {
  if (!address) return '';
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of address.split(',')) {
    let seg = raw.trim();
    if (!seg) continue;
    const province = seg.match(/^(.+?)\s+Province$/i) ?? seg.match(/^Provincia de\s+(.+)$/i);
    if (province?.[1]) seg = province[1].trim();
    const key = foldKey(seg);
    if (key === 'cuba' || key === 'cu') continue;
    seg = SEGMENT_ES[key] ?? seg;
    const finalKey = foldKey(seg);
    if (seen.has(finalKey)) continue;
    seen.add(finalKey);
    out.push(seg);
  }
  return out.join(', ');
}
