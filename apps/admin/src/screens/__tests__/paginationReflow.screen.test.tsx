import { describe, expect, it, vi } from 'vitest';
import { getButton, getSelect, press, renderScreen, selectOption } from '@tricigo/screen-test/dom';
import { ADMIN_PAGE_SIZES, DataTablePagination } from '@/components/data/DataTablePagination';

describe('table pagination on narrow cards', () => {
  // jsdom checks the layout rules. See the TG-308 plan for the browser measurements.
  it('lets the range and size selector move to separate lines without clipping the selector', async () => {
    const onChange = vi.fn();
    const { container } = await renderScreen(DataTablePagination, {
      state: { page: 1, pageSize: 10, total: 58 }, pageSizes: ADMIN_PAGE_SIZES, onChange,
    });
    const select = getSelect('Por página');
    const group = container.querySelector('[aria-live]')!.parentElement!;
    expect(group.contains(select)).toBe(true);
    expect(group.classList.contains('flex-wrap')).toBe(true);
    await selectOption(select, '100');
    expect(onChange).toHaveBeenCalledWith({ page: 0, pageSize: 100, total: 58 });
  });

  it.each([
    { page: 1, pageSize: 10, total: 58 },
    { page: 1, pageSize: 10, rowCount: 10, hasMore: true },
  ])('allows the pager to wrap without reversing or splitting its controls for %o', async state => {
    const onChange = vi.fn();
    await renderScreen(DataTablePagination, { state, onChange });
    const prev = getButton('Página anterior');
    const next = getButton('Página siguiente');
    const group = prev.parentElement!;
    expect(Array.from(group.querySelectorAll('button'))).toEqual([prev, next]);
    expect(group.classList.contains('flex-wrap')).toBe(true);
    await press(prev);
    await press(next);
    expect(onChange).toHaveBeenNthCalledWith(1, { ...state, page: 0 });
    expect(onChange).toHaveBeenNthCalledWith(2, { ...state, page: 2 });
  });
});
