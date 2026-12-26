// ============================================================
// What Motion is moving right now (TG-457), so that turning "reduce motion" on
// stops it there and then.
//
// No React Native in this file: the store of the level imports it.
// ============================================================

export interface Moving {
  /** Goes to its place at once, and tells whoever waits. */
  calm(): void;
}

/** In the order they started: a loop is before what it moves. */
const moving = new Set<Moving>();

export function startsMoving(it: Moving): void {
  moving.add(it);
}

export function stopsMoving(it: Moving): void {
  moving.delete(it);
}

export function calmMoving(): void {
  // One of them ending can end others: a loop, everything it moves.
  for (const it of [...moving]) if (moving.has(it)) it.calm();
}

export function resetMovingForTests(): void {
  moving.clear();
}
