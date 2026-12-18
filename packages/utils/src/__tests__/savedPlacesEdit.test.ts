// TG-175: editing a saved place must not move it out of its Casa / Trabajo
// slot. A row saved before `kind` existed holds the slot by its label; the
// editor used to write `kind: 'other'` on it and the shortcut disappeared.
import { describe, it, expect } from 'vitest';
import { heldFixedSlot, kindAfterEdit, resolveFixedPlaces } from '../savedPlaces';

const base = { address: 'Calle 23 e/ L y M, Vedado', latitude: 23.1399, longitude: -82.383 };

/** Save row `index` the way the editor does, and resolve the slots again. */
function editAndResolve<T extends { label: string; kind?: string | null }>(
  saved: T[],
  index: number,
  chosen: 'home' | 'work' | 'other' | null,
) {
  const kind = kindAfterEdit(saved[index]!, heldFixedSlot(saved, index), chosen);
  const edited = { ...saved[index]!, kind, details: 'Portón azul' };
  const next = saved.map((p, i) => (i === index ? edited : p));
  return { edited, slots: resolveFixedPlaces(next) };
}

describe('heldFixedSlot', () => {
  it('names the slot a row holds by the same first-match rule', () => {
    const casa = { ...base, label: 'Casa' };
    const casa2 = { ...base, label: 'Casa de mamá' };
    const gym = { ...base, label: 'Gimnasio', kind: 'other' as const };
    const oficina = { ...base, label: 'Oficina' };
    const list = [gym, casa, casa2, oficina];
    expect(heldFixedSlot(list, 0)).toBeNull();
    expect(heldFixedSlot(list, 1)).toBe('home');
    expect(heldFixedSlot(list, 2)).toBeNull();
    expect(heldFixedSlot(list, 3)).toBe('work');
    expect(heldFixedSlot(list, 9)).toBeNull();
  });
});

describe('kindAfterEdit — editing only the details', () => {
  it.each(['Casa', 'Trabajo'])('keeps a legacy %s row in its slot', (label) => {
    const legacy = { ...base, label };
    const other = { ...base, label: 'Gimnasio', kind: 'other' as const };
    const slot = label === 'Casa' ? 'home' : 'work';
    const { edited, slots } = editAndResolve([other, legacy], 1, null);
    expect(edited.kind).toBe(slot);
    expect(slots[slot]).toBe(edited);
  });

  it('keeps an intentional Otros row as Otros, even labelled Casa', () => {
    const otros = { ...base, label: 'Casa', kind: 'other' as const };
    const { edited, slots } = editAndResolve([otros], 0, null);
    expect(edited.kind).toBe('other');
    expect(slots.home).toBeUndefined();
    expect(slots.others).toEqual([edited]);
  });

  it('keeps an explicit kind as it was', () => {
    const home = { ...base, label: 'Mi refugio', kind: 'home' as const };
    const { edited, slots } = editAndResolve([home], 0, null);
    expect(edited.kind).toBe('home');
    expect(slots.home).toBe(edited);
  });

  it('does not let a legacy duplicate take the slot over', () => {
    const first = { ...base, label: 'Casa' };
    const dup = { ...base, label: 'Casa', address: 'Otra dirección' };
    const { edited, slots } = editAndResolve([first, dup], 1, null);
    expect(edited.kind).toBeUndefined();
    expect(slots.home).toBe(first);
    expect(slots.others).toEqual([edited]);
  });

  it('does not let the slot holder lose it to a later explicit duplicate', () => {
    const first = { ...base, label: 'Casa' };
    const explicit = { ...base, label: 'Nueva casa', kind: 'home' as const };
    const { edited, slots } = editAndResolve([first, explicit], 0, null);
    expect(slots.home).toBe(edited);
    expect(slots.others).toEqual([explicit]);
  });
});

describe('kindAfterEdit — a chip the rider tapped wins', () => {
  it('turns a legacy Casa into Otros when the rider picks Otro', () => {
    const legacy = { ...base, label: 'Casa' };
    const { edited, slots } = editAndResolve([legacy], 0, 'other');
    expect(edited.kind).toBe('other');
    expect(slots.home).toBeUndefined();
  });

  it('moves an Otros row to Trabajo when the rider picks Trabajo', () => {
    const otros = { ...base, label: 'Gimnasio', kind: 'other' as const };
    const { edited, slots } = editAndResolve([otros], 0, 'work');
    expect(slots.work).toBe(edited);
  });
});
