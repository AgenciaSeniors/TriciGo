export type Quality = 'lite' | 'standard' | 'full';
export type Preference = 'auto' | Quality;
export const preferences: Preference[] = ['auto', 'lite', 'standard', 'full'];

interface Signals {
  mbps?: number;
  effectiveType?: string;
  cellular?: boolean;
  rtt?: number;
  cores?: number;
  memory?: number;
  saveData?: boolean;
}

export function chooseQuality(choice: Preference, signals: Signals): Quality {
  if (signals.saveData) return 'lite';
  if (choice !== 'auto') return choice;
  const { mbps, effectiveType, rtt, cellular, cores, memory } = signals;
  if (!mbps || mbps < 2 || (rtt ?? 0) >= 500 || effectiveType?.includes('2g')) return 'lite';
  if (mbps < 8 || cellular || effectiveType === '3g' || (cores ?? 0) < 4 ||
    (memory !== undefined && memory < 4)) return 'standard';
  return 'full';
}

// Only use real, substantial transfers. A memory hit or 304 says nothing
// about the connection available for the following scene.
export function measuredRate(bytes: number, milliseconds: number) {
  if (bytes < 32000 || milliseconds < 25) return undefined;
  return bytes * 8 / milliseconds / 1000;
}

export function roadPose(seconds: number, progress: number) {
  const p = Math.min(1, Math.max(0, progress));
  const road = seconds * 660 + p * 1790;
  const travel = 840 * p * p * (3 - 2 * p);
  return { road, travel, bay: p * 186, angle: (road + travel) / 147 };
}

export function art(name: string) {
  return '/images/paseo/' + name;
}

export function still(name: string, detail: boolean) {
  return art(name + (detail ? '' : '-lite') + '.webp');
}
