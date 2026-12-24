// The orange drop pin of the brand, as a path: the outline of
// public/markers/dropoff-pin.png (99 % of its pixels), the pin the apps draw.
//
// The PNG was drawn 17 px wide inside a 44 px box with 12 px of nothing under
// the tip, so the destination showed about 50 m north of where it is at the
// zoom of a trip. As a path it is sharp at any size, its tip is the bottom of
// its box, and it shows without a connection.

/** Width and height of the drawing: the head at the top, the tip at the bottom centre. */
export const DROPOFF_PIN_BOX = { width: 393, height: 469 } as const;
/** The head is a circle; what shows through the letter is this disc behind it. */
export const DROPOFF_PIN_HEAD = { x: 196, y: 196, r: 185 } as const;

export const DROPOFF_PIN_PATH =
  'M196 467L256 419L296 381L321 354L347 320L367 288L380 260L389 230L392 210L393 196L392 174L386 142L378 120L370 105'
  + 'L314 130L306 132L226 164L164 193L155 198L158 198L236 176L238 176L236 179L154 218L130 230L100 247L94 249L86 236'
  + 'L80 218L78 202L79 172L85 152L92 136L100 124L114 109L130 96L142 90L162 81L178 78L204 77L228 81L246 87L258 95'
  + 'L268 102L269 106L268 110L266 113L234 126L214 139L203 148L204 148L231 138L326 100L346 94L362 92L360 86L353 78'
  + 'L333 56L318 43L297 28L276 18L256 10L212 1L180 1L176 3L162 4L140 9L110 21L92 31L66 50L47 68L34 86L22 106L12 126'
  + 'L5 148L1 176L1 208L5 236L12 260L26 290L34 302L66 346L97 380L138 418Z'
  + 'M188 308L166 305L148 299L136 293L120 281L110 272L100 260L95 252L95 250L110 244L158 229L166 225L174 223L242 200'
  + 'L304 179L310 179L313 180L315 182L315 204L312 220L306 238L297 254L286 268L272 282L258 292L246 298L226 305L212 308Z';

/** White around the pin, in the units of the drawing: about 2 px at the size of the map. */
export const DROPOFF_PIN_RIM = 46;

/** The pin on a map, in points: its head is as wide as the pickup's disc. */
export const DROPOFF_PIN_WIDTH = 40;
export const DROPOFF_PIN_HEIGHT = (DROPOFF_PIN_WIDTH * DROPOFF_PIN_BOX.height) / DROPOFF_PIN_BOX.width;

/** For the markers, which are not React. The page draws the same with <DropoffPin/>. */
export const DROPOFF_PIN_SVG =
  `<svg viewBox="0 0 ${DROPOFF_PIN_BOX.width} ${DROPOFF_PIN_BOX.height}" aria-hidden="true" focusable="false">`
  + `<path d="${DROPOFF_PIN_PATH}" fill="var(--map-dropoff-glyph)" stroke="var(--map-dropoff-glyph)" stroke-width="${DROPOFF_PIN_RIM}" stroke-linejoin="round"/>`
  + `<circle cx="${DROPOFF_PIN_HEAD.x}" cy="${DROPOFF_PIN_HEAD.y}" r="${DROPOFF_PIN_HEAD.r}" fill="var(--map-dropoff-glyph)"/>`
  + `<path fill-rule="evenodd" d="${DROPOFF_PIN_PATH}" fill="var(--map-dropoff-fill)"/></svg>`;
