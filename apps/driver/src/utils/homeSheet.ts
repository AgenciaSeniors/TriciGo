/**
 * The heights of the driver's home sheet and what they leave of the map (TG-110 point 1).
 *
 * The sheet used to open at a fixed 45 % and go up to 85 % of the whole screen, under the floating
 * header; "Conectarme" sat after the greeting and the notices, so it could end up out of view, and
 * the camera and the recenter button assumed a 45 % sheet whatever its real height. Now:
 *  - "Conectarme" (or "Pausar" / "Desconectar" online) is pinned to the bottom of the sheet
 *    (DraggableSheet's footer), in view at every height;
 *  - the sheet opens at the height of what it must show (the day's numbers, the state, the one
 *    notice) plus the pinned action, measured on screen;
 *  - it stops under the header (topInset), and every height is in pixels of the room below it;
 *  - the camera's bottom padding and the recenter button follow the sheet's real height.
 */
import { MAP_ORNAMENT_HEIGHT, placeMapOrnaments } from '@tricigo/utils';

import { isLargeText } from '@tricigo/ui/largeText';

/** gorhom's handle. */
export const HOME_SHEET_HANDLE_H = 24;
/**
 * The map the sheet always leaves under the header (TG-110 B4): room for the driver's marker and
 * the recenter button (44 pt, 16 pt above the sheet), also with large text. Content taller than
 * what is left scrolls inside the sheet, with the action pinned at its bottom.
 */
export const HOME_SHEET_MIN_MAP_H = 160;
/** The recenter button and the gap it keeps under the header. */
const RECENTER_H = 44;
const RECENTER_GAP = 8;
/** The most the sheet covers of the room below the header. */
const MAX_SHARE = 0.85;
/** Before the content is measured. */
const FALLBACK_SHARE = 0.45;

export interface HomeSheetSizes {
  /** The screen's height above the tab bar. */
  containerH: number;
  /** Where the sheet stops at the top: the safe-area top plus the floating header. */
  topInset: number;
  /** What the sheet must show when it opens, measured (0 while unknown). */
  peekH: number;
  /** The pinned action with its padding, measured (0 while unknown). */
  footerH: number;
  /** m3 B4: what the lowest snap must hold (homeSheetMustShow), never cut. 0: nothing beyond the action. */
  mustShowH?: number;
}

/**
 * Pixel snap points, lowest first: the measured opening height, and most of the room.
 *
 * Always two, and never the same height. gorhom keeps the driver's place as an index: with the sheet pulled up
 * and one height left (the window got smaller, or a long notice came), that place had no height and the sheet
 * stayed where it was, not at the height the camera and the pinned action were told.
 */
export function homeSheetSnapPoints({ containerH, topInset, peekH, footerH, mustShowH = 0 }: HomeSheetSizes): [number, number] {
  const room = Math.max(0, containerH - topInset);
  // The pinned action (with the handle) is never cut, nor (m3 B4) the day's numbers above it
  // (mustShowH, homeSheetMustShow); above that, the map keeps its minimum.
  const actionOnly = footerH > 0 ? HOME_SHEET_HANDLE_H + Math.round(footerH) : 0;
  const keep = Math.max(actionOnly, Math.round(mustShowH));
  const cap = Math.min(room, Math.max(keep, room - HOME_SHEET_MIN_MAP_H));
  const high = Math.min(cap, Math.round(room * MAX_SHARE));
  const measured = peekH > 0 && footerH > 0;
  const lowest = Math.min(cap, Math.max(keep, measured
    ? HOME_SHEET_HANDLE_H + Math.round(peekH) + Math.round(footerH)
    : Math.round(room * FALLBACK_SHARE)));
  if (lowest < high) return [lowest, high];
  // Content that fills what the sheet may take: one pixel apart, inside the map reserve unless the lowest
  // is already what is never cut. With no room at all (or not known yet), two heights all the same.
  const top = Math.max(2, lowest > keep ? lowest : Math.min(room, lowest + 1));
  return [top - 1, top];
}

/** The sheet's height at a snap index (0 when closed). */
export function homeSheetHeightAt(points: readonly number[], index: number): number {
  if (index < 0) return 0;
  return points[Math.min(index, points.length - 1)] ?? 0;
}

/**
 * Where the round buttons of the map's right column sit, below the safe-area top (index.tsx):
 * popular zones, simple map, suggest a place and, in dev builds, the vehicle preview. 44 pt each.
 */
export const HOME_MAP_CONTROL_TOPS = { popular: 64, simple: 116, suggest: 168, preview: 220 } as const;
const CONTROL_H = 44;

/**
 * The tab bar's height ((tabs)/_layout.tsx): 64 pt plus the bottom safe area. The home's container
 * is the window less this, which is what its onLayout reports; the home uses it until then.
 */
export function homeTabBarHeight(bottomInset: number): number {
  return 64 + Math.max(0, bottomInset);
}

type MapControlKey = keyof typeof HOME_MAP_CONTROL_TOPS;
/**
 * TG-110 m3 round 2 B4: the right column's buttons, most important first. When the column does not
 * fit above the sheet, the ones at the end hide first: the vehicle preview (dev builds only), then
 * «Sugerir lugar», then «Modo de mapa simple»; «Zonas populares» is the last to go.
 */
export const HOME_MAP_CONTROL_PRIORITY: readonly MapControlKey[] = ['popular', 'simple', 'suggest', 'preview'];
/** The gap a round button keeps above the sheet's top edge. */
const CONTROL_SHEET_GAP = 8;

/**
 * Where the right column's round buttons go (TG-110 m3 round 2 B4), given the window y of the
 * sheet's top edge at its lowest snap (`sheetTop`: the container's height, i.e. the window less the
 * tab bar with the bottom safe area, less that snap; 0 or less while unknown).
 *  - When every shown button fits at its usual place, ending 8 pt above the sheet: unchanged.
 *  - Otherwise the slots that fit are counted, the most important buttons
 *    (HOME_MAP_CONTROL_PRIORITY) take them from the top down, and the rest are not drawn. A button
 *    is never drawn under the sheet. Nothing moves to the left edge: the hot-zone banner runs
 *    across under the header, and the bottom-left corner is the map's attribution (TG-8).
 * `tops` holds a window y for each button to draw; `bottom` is the column's lowest edge (0: none).
 */
export function homeMapControlsLayout({
  safeTop,
  sheetTop,
  shown,
}: {
  safeTop: number;
  sheetTop: number;
  shown: Record<MapControlKey, boolean>;
}): { tops: Partial<Record<MapControlKey, number>>; bottom: number } {
  const wanted = HOME_MAP_CONTROL_PRIORITY.filter((key) => shown[key]);
  const natural = (key: MapControlKey) => safeTop + HOME_MAP_CONTROL_TOPS[key];
  const limit = sheetTop - CONTROL_SHEET_GAP;
  const tops: Partial<Record<MapControlKey, number>> = {};
  if (sheetTop <= 0 || wanted.every((key) => natural(key) + CONTROL_H <= limit)) {
    for (const key of wanted) tops[key] = natural(key);
  } else {
    const slots = Object.values(HOME_MAP_CONTROL_TOPS)
      .map((top) => safeTop + top)
      .sort((a, b) => a - b)
      .filter((top) => top + CONTROL_H <= limit);
    wanted.slice(0, slots.length).forEach((key, i) => { tops[key] = slots[i]!; });
  }
  const bottom = Math.max(0, ...Object.values(tops).map((top) => top + CONTROL_H));
  return { tops, bottom };
}

/** The bottom edge (window y) of the lowest round button shown in the right column, or 0. */
export function homeMapControlsBottom({
  safeTop,
  ...shown
}: { safeTop: number } & Record<keyof typeof HOME_MAP_CONTROL_TOPS, boolean>): number {
  let bottom = 0;
  for (const key of Object.keys(HOME_MAP_CONTROL_TOPS) as Array<keyof typeof HOME_MAP_CONTROL_TOPS>) {
    if (shown[key]) bottom = Math.max(bottom, safeTop + HOME_MAP_CONTROL_TOPS[key] + CONTROL_H);
  }
  return bottom;
}

/**
 * The camera padding and the recenter button's offset for a sheet of `sheetH`. The map is drawn
 * window-tall, so its bottom edge lies under the tab bar: the distance from it to the sheet's top
 * edge is the tab bar plus the sheet.
 *
 * TG-110 m2 B6: the recenter button shares the right edge with the round buttons of the right
 * column (`columnBottom`, homeMapControlsBottom). When the sheet rises so far that the button
 * would reach them, it moves to the left, beside the Mapbox logo and its "i" (TG-8).
 */
export function homeMapInsets({
  windowH,
  containerH,
  topInset,
  sheetH,
  columnBottom = 0,
}: { windowH: number; containerH: number; topInset: number; sheetH: number; columnBottom?: number }) {
  const underTabBar = Math.max(0, windowH - containerH);
  const paddingBottom = Math.max(0, sheetH) + underTabBar;
  // Never under the header (B4): where the sheet leaves no room, the button sits on its edge.
  const highestBottom = Math.max(0, windowH - topInset - RECENTER_H - RECENTER_GAP);
  const recenterBottom = Math.min(paddingBottom + 16, highestBottom);
  const recenterTop = windowH - recenterBottom - RECENTER_H;
  const recenterSide: 'right' | 'left' = columnBottom > 0 && recenterTop < columnBottom + RECENTER_GAP ? 'left' : 'right';
  return { paddingTop: topInset, paddingBottom, recenterBottom, recenterSide };
}

/** The assistant's button (AssistantPill). */
export const HOME_ASSISTANT_H = 52;

/**
 * Where the assistant's button goes on the left edge of the home (TG-38): over the Mapbox logo and its "i", wherever
 * the sheet leaves them (`covers`: what the map places them with, TG-8), and over the recenter button when that one
 * moved beside them. null: it does not fit under what covers the top of the map, and it is not drawn, because Help and
 * the wallet have it too.
 *
 * It is a `bottom` of the home's container, which ends where the tab bar starts. The map and `recenterBottom` go to
 * the end of the window, under that bar.
 */
export function homeAssistantBottom({
  covers, containerH, recenterBottom, recenterSide,
}: { covers: { mapHeight: number; top: number; bottom: number }; containerH: number; recenterBottom: number; recenterSide: 'right' | 'left' }): number | null {
  const { mapHeight, top } = covers;
  const logoTop = placeMapOrnaments(covers) + MAP_ORNAMENT_HEIGHT;
  const fromWindow = Math.max(logoTop, recenterSide === 'left' ? recenterBottom + RECENTER_H : 0) + RECENTER_GAP;
  // While the window's height is not known (0) there is nothing to fit it against.
  if (mapHeight > 0 && mapHeight - fromWindow - HOME_ASSISTANT_H < top + RECENTER_GAP) return null;
  return fromWindow - Math.max(0, mapHeight - containerH);
}

/**
 * TG-110 m3 B4: from the sheet's top edge to the summary's top: the handle, the content's padding
 * (4) and the content block's own padding (4).
 */
export const HOME_SHEET_CONTENT_TOP = HOME_SHEET_HANDLE_H + 4 + 4;
/** DraggableSheet's footer padding (8 above, 8 below). */
const FOOTER_PAD = 16;

/**
 * The day's numbers (HomeSummary) in its two forms, line by line: the component sets exactly these
 * line heights, so its height is known before it is laid out. 'compact' is for a phone where the
 * full one would push the sheet into the map reserve (m3 B4).
 */
export const HOME_SUMMARY_LINES = {
  full: { padV: 12, label: 16, labelGap: 2, amount: 26, line: 16, lineGap: 2 },
  compact: { padV: 6, label: 14, labelGap: 0, amount: 20, line: 14, lineGap: 0 },
} as const;
export type HomeSummaryVariant = keyof typeof HOME_SUMMARY_LINES;

/**
 * What could not be read of the day (TG-36): nothing of it ('day'), or only the amount, because what
 * TriciGo paid for a trip's promotion is missing ('amount'). null: it was read, or it is on its way.
 */
export type HomeUnread = 'day' | 'amount' | null;
export function homeTodayUnread(today: { amount: number | null; trips: number | null } | null): HomeUnread {
  if (!today || today.amount !== null) return null;
  return today.trips === null ? 'day' : 'amount';
}

/** Whether the summary has the line of the trip count: not for a day that was not read, nor beside «Reintentar» in the compact form. */
export function homeSummaryHasTrips(variant: HomeSummaryVariant, unread: HomeUnread): boolean {
  return unread === null || (unread === 'amount' && variant === 'full');
}

/**
 * The summary's height (its 1 pt border included, its bottom margin not). With an unread amount two
 * lines say so and offer «Reintentar», and there is no comparison with yesterday.
 */
export function homeSummaryHeight(
  variant: HomeSummaryVariant, withLastRide: boolean, withComparison = false, unread: HomeUnread = null,
): number {
  const l = HOME_SUMMARY_LINES[variant];
  // The trip count, what could not be read, the last ride's figure and, only in the full form, the
  // comparison with yesterday.
  const lines = (homeSummaryHasTrips(variant, unread) ? 1 : 0) + (unread ? 2 : 0) + (withLastRide ? 1 : 0)
    + (withComparison && variant === 'full' ? 1 : 0);
  return 2 + 2 * l.padV + l.label + l.labelGap + l.amount + lines * (l.line + l.lineGap);
}

/** The line under "Conectarme" when the server is out of reach (TG-113): its gap and line height. */
export const HOME_CONNECTION_LINE = { gap: 8, line: 20 } as const;

/** A button of the pinned actions, and the gap between two of them. */
export const HOME_ACTION = { minH: 48, line: 18, padV: 6, gap: 10 } as const;
/** The window's width and the person's text size (`useWindowDimensions`). */
export interface HomeTextSize { windowW: number; fontScale: number }
const NORMAL_TEXT: HomeTextSize = { windowW: 0, fontScale: 1 };

/**
 * Whether the two pinned actions go one under the other. The answer comes from the window and the
 * text size, never from how the row wrapped: the sheet needs its height before it is laid out, and
 * a height that changes while the sheet opens leaves it below the screen (reanimated 4.3.0).
 *
 * In a row each button has half the sheet (its 40 of padding and the gap out), less the icon (22)
 * and 8 on each side. "Desconectar" is 80 pt wide at 14, and "Reanudar trabajo" never fits large.
 */
export function homeActionsStacked({ windowW, fontScale }: HomeTextSize, isOnBreak = false): boolean {
  if (!isLargeText(fontScale)) return false;
  return isOnBreak || (windowW - 40 - HOME_ACTION.gap) / 2 - 22 - 16 < 80 * fontScale;
}

/** The two pinned actions: one row of 48, or two buttons whose line grows with the text. */
function homeActionsHeight(text: HomeTextSize, isOnBreak: boolean): number {
  if (!homeActionsStacked(text, isOnBreak)) return HOME_ACTION.minH;
  const button = Math.max(HOME_ACTION.minH, Math.ceil(HOME_ACTION.line * text.fontScale) + 2 * HOME_ACTION.padV);
  return 2 * button + HOME_ACTION.gap;
}

/**
 * The pinned footer's height in each state, with DraggableSheet's padding: "Conectarme" (60) and,
 * out of reach, the line under it; "Pausar · Desconectar" (48); on a break "Reanudar trabajo" (56)
 * above "Desconectar completamente" (4 + 44), or both in one row (48) in the compact form. The two
 * that share a row go one under the other with large text (homeActionsStacked).
 */
export function homeFooterHeight({
  isOnline, isOnBreak, reachable, compact, text = NORMAL_TEXT,
}: { isOnline: boolean; isOnBreak: boolean; reachable: boolean; compact: boolean; text?: HomeTextSize }): number {
  if (!isOnline) return FOOTER_PAD + 60 + (reachable ? 0 : HOME_CONNECTION_LINE.gap + HOME_CONNECTION_LINE.line);
  if (isOnBreak) return FOOTER_PAD + (compact ? homeActionsHeight(text, true) : 56 + 4 + 44);
  return FOOTER_PAD + homeActionsHeight(text, false);
}

/**
 * The one sizing rule of the home sheet's lowest height (TG-110 m3 B4): it always holds the
 * handle, the day's numbers and the state's action. The full summary when that fits above the map
 * reserve; otherwise the compact one (and, on a break, the two actions in one row). Only when even
 * the compact form does not fit does the map reserve give way: the figures and the action are never
 * covered. An unknown window height (0) keeps the full form.
 */
export function homeSummaryVariant({
  containerH, topInset, isOnline, isOnBreak, reachable, withLastRide, withComparison = false, unread = null, text,
}: {
  containerH: number; topInset: number; isOnline: boolean; isOnBreak: boolean; reachable: boolean; withLastRide: boolean;
  withComparison?: boolean; unread?: HomeUnread; text?: HomeTextSize;
}): HomeSummaryVariant {
  if (containerH <= 0) return 'full';
  const cap = Math.max(0, containerH - topInset) - HOME_SHEET_MIN_MAP_H;
  const full = HOME_SHEET_CONTENT_TOP + homeSummaryHeight('full', withLastRide, withComparison, unread)
    + homeFooterHeight({ isOnline, isOnBreak, reachable, compact: false, text });
  return full <= cap ? 'full' : 'compact';
}

/**
 * Off shift, whether the greeting gives its place to the notice. Over the map reserve a phone of
 * 360 × 640 has 284 pt: with the numbers, the state, the greeting and the button, none was left for
 * the notice that says why the button is off.
 */
export function homeGreetingGivesWay({ containerH, topInset }: { containerH: number; topInset: number }): boolean {
  return containerH > 0 && containerH - topInset < 480;
}

/** What the lowest snap must hold: the handle and paddings, the summary and the pinned footer. */
export function homeSheetMustShow({ summaryH, footerH }: { summaryH: number; footerH: number }): number {
  return HOME_SHEET_CONTENT_TOP + Math.round(summaryH) + Math.round(footerH);
}

/** Heights used until the sheet has measured them (the online sheet at normal text size). */
const EST = { actionH: 48 } as const;
/** The countdown's own heights until measured, and its outer margins (8 compact, 10 full). */
const COUNTDOWN = { fullH: 96, compactH: 52, fullGap: 10, compactGap: 8 } as const;

export type HomeAutoNavLayout = 'full' | 'compact' | 'suspended';

/**
 * How the auto-navigation countdown sits in the pinned footer (TG-110 m2 B5). The pinned footer
 * is never cut, so a tall countdown on a small screen left no room for the day's numbers: on a
 * 320×480 phone the sheet's cap equalled the handle plus the footer, 0 pt of content. Now the
 * countdown is shown only when the summary (balance and today), the state's action and the
 * countdown all fit above the map reserve: the full banner if it fits, a one-row countdown with
 * "Quedarme aquí" if only that fits, and otherwise no auto-navigation ('suspended': nothing counts
 * and the navigation app never opens) until the screen leaves room. Heights not measured yet
 * (0) use estimates; an unknown window height (0, only before the first layout) keeps the banner.
 * m3 B4: every spacing counts, the content's two paddings and the countdown's outer margin too.
 */
export function homeAutoNavLayout({
  containerH,
  topInset,
  summaryH,
  actionH,
  fullH,
  compactH,
}: {
  containerH: number;
  topInset: number;
  summaryH: number;
  actionH: number;
  fullH: number;
  compactH: number;
}): HomeAutoNavLayout {
  // The window's height is not known yet (0): nothing to size against, keep the banner.
  if (containerH <= 0) return 'full';
  const room = Math.max(0, containerH - topInset);
  const cap = room - HOME_SHEET_MIN_MAP_H;
  const base = HOME_SHEET_CONTENT_TOP + (summaryH || homeSummaryHeight('full', false)) + (actionH || EST.actionH) + FOOTER_PAD;
  if (base + (fullH || COUNTDOWN.fullH) + COUNTDOWN.fullGap <= cap) return 'full';
  if (base + (compactH || COUNTDOWN.compactH) + COUNTDOWN.compactGap <= cap) return 'compact';
  return 'suspended';
}
