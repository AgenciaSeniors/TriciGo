// The height track.css gives the panel of a ride on a phone, worked out from its own rule:
// a test that draws the panel fails when the rule and lib/trackPanelSnap.ts stop agreeing.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../app/track/[id]/track.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The rules of track.css for a phone. */
export const phoneCss = /@media\s*\(max-width:\s*768px\)\s*\{([\s\S]*)$/.exec(css)?.[1] ?? '';

const HEIGHT = /height:\s*max\((\d+)px,\s*min\(calc\(var\(--track-panel-pct, 55\) \* 1(d?vh)\), calc\(100(d?vh) - var\(--track-panel-top, var\(--covered-top, 69px\)\) - (\d+)px\)\)\);/g;

/** The two ways the panel says its height: for a browser without `dvh`, and for the rest. */
export function panelHeightRules() {
  return [...phoneCss.matchAll(HEIGHT)].map(([, floor, unit, whole, strip]) => ({ floor: Number(floor), unit, whole, strip: Number(strip) }));
}

export function cssPanelPx(pct: number, screen: number, header: number): number {
  const rule = panelHeightRules()[0];
  if (!rule) throw new Error('track.css has no height rule for .track-panel');
  return Math.max(rule.floor, Math.min((pct * screen) / 100, screen - header - rule.strip));
}
