// ============================================================
// The strip of the Mapbox logo and the "i" on the booking map (TG-8).
//
// Mapbox's terms want both in view on every map. One order for what is over it: first the button
// is on the screen and the list shows a vehicle or a field; then the logo keeps its 44 points; and
// when a phone has no room for both, the sheet is as tall as it was before.
//
// The address card was measured on a phone of 360 x 800 with a bar of 24: up to 214 with two rows and
// 304 with two stops or three; 240 and 342 with letters at 130 %, 332 and 480 at 200 %.
// ============================================================

import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_STRIP, placeMapOrnaments } from '@tricigo/utils';
import { bookingSheetLayout, bookingSheetMaxHeight, keyboardSheetLayout, keyboardSheetMaxHeight, pickupPanelMaxHeight } from '../mapPadding';

/** The handle, the button, and the padding under it. */
const fixedWith = (bottom: number) => 24 + 64 + bottom + 8;
/** A vehicle, or a field, over the end of the list that fades. */
const LIST = 72;
const BAR = 24;
/** Down to where the address card goes, with a status bar of 24. */
const CARD = { 1: { ends: 214, stops: 304 }, 1.3: { ends: 240, stops: 342 }, 2: { ends: 332, stops: 480 } } as const;
const NOTICE = { 1: 136, 1.3: 158, 2: 280 } as const;
type Scale = keyof typeof CARD;

/** Where the logo ends up between the card and the sheet, measured down from the top of the map. */
function logoOn(mapHeight: number, top: number, sheetTop: number) {
  const bottom = placeMapOrnaments({ mapHeight, top, bottom: mapHeight - sheetTop });
  return { top: mapHeight - bottom - MAP_ORNAMENT_HEIGHT, bottom: mapHeight - bottom };
}

const PHONES = [[320, 568], [360, 640], [390, 844], [412, 915]] as const;
const SCALES: Scale[] = [1, 1.3];
const cells = PHONES.flatMap(([, h]) => SCALES.flatMap((scale) => (['ends', 'stops'] as const).flatMap((card) =>
  [0, 24, 34].flatMap((safe) => [false, true].flatMap((short) => [false, true].map((isDelivery) => ({ h, scale, card, safe, short, isDelivery })))))));

describe('the booking sheet with the keyboard closed', () => {
  // The one that has no room for both: stops and larger letters on the shortest phone, with a bar under the button.
  const noRoom = (c: (typeof cells)[number]) => c.h === 568 && c.scale === 1.3 && c.card === 'stops' && c.safe > 0;

  it.each(cells.filter((c) => !noRoom(c)))('$h tall, letters x$scale, card with $card, bar of $safe, short balance $short, delivery $isDelivery: the logo is whole', ({ h, scale, card, safe, short, isDelivery }) => {
    const topReserved = CARD[scale][card];
    const fixed = fixedWith(safe);
    const notice = short ? NOTICE[scale] : 0;
    const { maxHeight, noticeInList } = bookingSheetLayout({ mapHeight: h, topReserved, isDelivery, fixed, line: 0, notice });
    expect(maxHeight - fixed - (noticeInList ? 0 : notice)).toBeGreaterThanOrEqual(LIST);
    const logo = logoOn(h, topReserved, h - maxHeight);
    expect(logo.top).toBeGreaterThanOrEqual(topReserved);
    expect(logo.bottom).toBeLessThanOrEqual(h - maxHeight);
  });

  it.each(cells.filter(noRoom))('$h tall, letters x$scale, stops, bar of $safe: no room for both, so the sheet is what it was', ({ h, scale, card, safe, isDelivery }) => {
    const topReserved = CARD[scale][card];
    const fixed = fixedWith(safe);
    expect(bookingSheetLayout({ mapHeight: h, topReserved, isDelivery, fixed, line: 0, notice: 0 }).maxHeight)
      .toBe(bookingSheetMaxHeight({ mapHeight: h, topReserved, isDelivery, fixed }));
  });

  it('a notice that takes the strip of the logo goes into the list', () => {
    // Over the button the sheet needs 278 points and the logo leaves 266; in the list it needs 168.
    expect(bookingSheetLayout({ mapHeight: 640, topReserved: 330, isDelivery: false, fixed: fixedWith(0), line: 0, notice: 110 }))
      .toEqual({ maxHeight: 640 - 330 - MAP_ORNAMENT_STRIP, noticeInList: true });
  });

  // Letters at 200 % too, where the line of a lost connection takes two rows.
  it.each([[24, 1], [48, 1.3], [72, 2]] as const)('a line of %i over the button, letters x%f: a vehicle and the logo while there is room, and the notice does not move with it', (offlineLine, scale) => {
    for (const h of [568, 600, 640, 667, 700, 740, 780, 800, 844, 915]) for (const topReserved of [150, 180, ...Object.values(CARD[scale])])
      for (const safe of [0, 24, 34]) for (const notice of [0, 110, NOTICE[scale]]) for (const isDelivery of [false, true]) {
        const fixed = fixedWith(safe);
        const [without, withIt] = [0, offlineLine].map((line) => bookingSheetLayout({ mapHeight: h, topReserved, isDelivery, fixed, line, offlineLine, notice }));
        const where = JSON.stringify({ h, topReserved, safe, notice, isDelivery });
        expect(withIt!.noticeInList, where).toBe(without!.noticeInList);
        for (const [line, { maxHeight, noticeInList }] of [[0, without!], [offlineLine, withIt!]] as const) {
          const under = fixed + line + (noticeInList ? 0 : notice);
          // Half the screen is the most a sheet with nothing else to show takes.
          if (h / 2 >= fixed + line + LIST) expect(maxHeight - under, where).toBeGreaterThanOrEqual(LIST);
          if (h - topReserved - MAP_ORNAMENT_STRIP >= fixed + line + LIST) expect(h - maxHeight - topReserved, where).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
        }
      }
  });

  it('never taller than it was', () => {
    for (const { h, scale, card, safe, isDelivery } of cells) {
      const at = { mapHeight: h, topReserved: CARD[scale][card], isDelivery, fixed: fixedWith(safe) };
      expect(bookingSheetLayout({ ...at, line: 0, notice: 0 }).maxHeight).toBeLessThanOrEqual(bookingSheetMaxHeight(at));
    }
  });
});

describe('the panel that asks for the pickup', () => {
  it.each(PHONES)('%i x %i: under the logo', (_w, h) => {
    const max = pickupPanelMaxHeight({ mapHeight: h, topReserved: 170, fixed: 36 + BAR })!;
    expect(h - max - 170).toBe(MAP_ORNAMENT_STRIP);
  });

  it('with no room for a button and the logo it has no limit, as before', () => {
    expect(pickupPanelMaxHeight({ mapHeight: 480, topReserved: 414, fixed: 36 })).toBeUndefined();
  });
});

describe('the sheet on the keyboard', () => {
  const at = (mapHeight: number, topReserved: number, fixed = fixedWith(0)) => keyboardSheetLayout({
    mapHeight, raised: 300, topInset: BAR, topReserved, fixed, max: keyboardSheetMaxHeight(mapHeight, 300, BAR),
  });

  it('the card stays when the logo fits under it', () => {
    expect(at(800, 214)).toEqual({ maxHeight: 800 - 300 - 214 - MAP_ORNAMENT_STRIP, hideCard: false });
  });

  it('on a shorter phone the card steps aside while the rider types', () => {
    const { maxHeight, hideCard } = at(640, 214);
    expect(hideCard).toBe(true);
    expect(640 - 300 - maxHeight - BAR).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
    expect(maxHeight).toBeGreaterThanOrEqual(fixedWith(0) + LIST);
  });

  it('the field and the button come before the logo', () => {
    // A notice over the button: what is left for the list and the logo is less than a field.
    expect(at(569, 214, fixedWith(0) + 136)).toEqual({ maxHeight: keyboardSheetMaxHeight(569, 300, BAR), hideCard: false });
  });
});
