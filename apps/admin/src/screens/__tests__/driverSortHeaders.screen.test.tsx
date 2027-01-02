import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { press, renderScreen } from '@tricigo/screen-test/dom';
import { SortableHeader } from '@/components/ui/SortableHeader';

const columns = [
  ['status', 'Estado'],
  ['rating_avg', 'Calificación'],
  ['created_at', 'Registro'],
] as const;

async function renderHeaders() {
  const sort = vi.fn();
  function Table() {
    const [active, setActive] = useState<string | null>(null);
    const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
    const toggle = (key: string) => {
      sort(key);
      setDirection(key === active && direction === 'asc' ? 'desc' : 'asc');
      setActive(key);
    };
    return (
      <table>
        <thead>
          <tr>
            {columns.map(([key, label]) => (
              <SortableHeader key={key} label={label} sortKey={key} currentSortKey={active}
                sortDirection={direction} onSort={toggle} />
            ))}
          </tr>
        </thead>
      </table>
    );
  }
  const { container } = await renderScreen(Table);
  return { sort, headers: Array.from(container.querySelectorAll('th')) };
}

it('keeps each column header and gives its button the localized visible name', async () => {
  const { headers } = await renderHeaders();
  expect(headers).toHaveLength(columns.length);
  headers.forEach((header, index) => {
    expect(header.getAttribute('role')).toBeNull();
    expect(header.scope).toBe('col');
    expect(header.hasAttribute('tabindex')).toBe(false);
    const button = header.querySelector('button')!;
    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe(columns[index]![1]);
    expect(button.textContent).toContain(columns[index]![1]);
  });
});

it('updates the active header only and requests one sort per activation', async () => {
  const { headers, sort } = await renderHeaders();
  const directions = () => headers.map((header) => header.getAttribute('aria-sort'));
  const buttons = headers.map((header) => header.querySelector('button'));
  expect(buttons.every(Boolean)).toBe(true);
  expect(directions()).toEqual([null, null, null]);
  await press(buttons[0]!);
  expect(directions()).toEqual(['ascending', null, null]);
  await press(buttons[0]!);
  expect(directions()).toEqual(['descending', null, null]);
  await press(buttons[2]!);
  expect(directions()).toEqual([null, null, 'ascending']);
  expect(sort.mock.calls).toEqual([['status'], ['status'], ['created_at']]);
});
