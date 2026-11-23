import { describe, it, expect } from 'vitest';
import { appendNewById } from '../listPaging';

const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }));

describe('appendNewById', () => {
  it('drops the rows of the next page that are already on screen', () => {
    // A row landed on top: the page at offset 3 starts with r2 again.
    expect(appendNewById(rows(0, 3), rows(2, 3)).map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
  });

  it('keeps one copy of a row repeated inside the new page', () => {
    expect(appendNewById(rows(0, 1), [{ id: 'r1' }, { id: 'r1' }]).map((r) => r.id)).toEqual(['r0', 'r1']);
  });

  it('keeps the order and does not touch the list it was given', () => {
    const prev = rows(0, 2);
    const merged = appendNewById(prev, rows(2, 2));
    expect(merged.map((r) => r.id)).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(prev.map((r) => r.id)).toEqual(['r0', 'r1']);
  });
});
