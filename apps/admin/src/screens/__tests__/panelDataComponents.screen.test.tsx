import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getButton, getSelect, press, renderScreen, screenText, selectOption } from '@tricigo/screen-test/dom';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { DataTablePagination } from '@/components/data/DataTablePagination';
import { FilterBar } from '@/components/data/FilterBar';

describe('panel data components', () => {
  it('exposes the controlled sort on just the active column, including aliased keys', async () => {
    const rows = [{ id: 'one', full_name: 'Registro 1', created_at: '2026-12-18' }];
    const columns: DataColumn<(typeof rows)[number]>[] = [
      { id: 'name', header: 'Nombre', sortKey: 'full_name', cell: (row) => row.full_name },
      { id: 'created_at', header: 'Registrado', sortKey: 'created_at', cell: (row) => row.created_at },
      { id: 'id', header: 'ID', cell: (row) => row.id },
    ];
    function Directory() {
      const [sort, setSort] = useState<SortState | null>(null);
      return <DataTable columns={columns} rows={rows} keyField="id" sort={sort} onSortChange={setSort} />;
    }

    const { container } = await renderScreen(Directory);
    const directions = () => Array.from(container.querySelectorAll('th'), (th) => th.getAttribute('aria-sort'));
    expect(directions()).toEqual([null, null, null]);
    await press(getButton('Nombre'));
    expect(directions()).toEqual(['ascending', null, null]);
    await press(getButton('Nombre'));
    expect(directions()).toEqual(['descending', null, null]);
    await press(getButton('Registrado'));
    expect(directions()).toEqual([null, 'ascending', null]);
  });

  it('keeps both generated and custom action columns at the right edge', async () => {
    const rows = [{ id: 'one' }];
    const columns: DataColumn<(typeof rows)[number]>[] = [
      { id: 'id', header: 'ID', cell: (row) => row.id },
    ];
    const { container } = await renderScreen(() => (
      <>
        <DataTable columns={columns} rows={rows} keyField="id" stickyHeader
          rowActions={[{ label: 'Abrir', onClick: vi.fn() }]} />
        <DataTable columns={[...columns, {
          id: 'actions', header: 'Acciones', cell: () => <button type="button">Editar</button>,
          stickyRight: true,
        }]} rows={rows} keyField="id" />
      </>
    ));

    const cells = container.querySelectorAll('thead th:last-child, tbody td:last-child');
    expect(cells).toHaveLength(4);
    for (const cell of cells) {
      expect(cell.classList.contains('sticky')).toBe(true);
      expect(cell.classList.contains('right-0')).toBe(true);
      expect(cell.classList.contains('bg-surface-elevated')).toBe(true);
    }
    expect(container.querySelector('thead')?.classList.contains('top-0')).toBe(true);
  });

  it('shows the complete content in the title of a truncated cell', async () => {
    const name = 'Un nombre de prueba que necesita más espacio que la columna';
    const { container } = await renderScreen(() => (
      <DataTable columns={[{
        id: 'name', header: 'Nombre', cell: (row) => row.name, truncate: { maxWidth: '12rem' },
      }]} rows={[{ name }]} keyField="name" />
    ));

    const cell = container.querySelector('td[title]');
    expect(cell?.getAttribute('title')).toBe(name);
    expect(cell?.querySelector<HTMLElement>('.truncate')?.style.maxWidth).toBe('12rem');
  });

  it('wraps the status filters and keeps the last filter operable by its button', async () => {
    const onTabChange = vi.fn();
    const { container } = await renderScreen(() => (
      <FilterBar tabs={[{ id: 'all', label: 'Todos' }, { id: 'disputed', label: 'En disputa' }]}
        activeTab="all" onTabChange={onTabChange} />
    ));

    expect(container.querySelector('nav')?.classList.contains('flex-wrap')).toBe(true);
    expect(getButton('Todos').getAttribute('aria-pressed')).toBe('true');
    await press(getButton('En disputa'));
    expect(onTabChange).toHaveBeenCalledWith('disputed');
  });

  it('shows Anterior on both ends, reports the known range, and resets the page when resizing', async () => {
    const onChange = vi.fn();
    const pagination = await renderScreen(DataTablePagination, {
      state: { page: 0, pageSize: 20, total: 21 },
      onChange,
      pageSizes: [10, 20, 50],
    });

    expect(getButton(/^(Página )?anterior$/i).hasAttribute('disabled')).toBe(true);
    expect(screenText()).toContain('1 a 20 de 21');
    expect(getSelect('Por página').value).toBe('20');

    await pagination.unmount();
    await renderScreen(DataTablePagination, {
      state: { page: 1, pageSize: 20, total: 21 },
      onChange,
      pageSizes: [10, 20, 50],
    });
    expect(getButton(/^(Página )?anterior$/i).hasAttribute('disabled')).toBe(false);
    expect(getButton(/^(Página )?siguiente$/i).hasAttribute('disabled')).toBe(true);
    expect(screenText()).toContain('21 a 21 de 21');
    await selectOption(getSelect('Por página'), '10');
    expect(onChange).toHaveBeenCalledWith({ page: 0, pageSize: 10, total: 21 });
  });

  it('omits the size selector for a list with a fixed size and keeps the controls on an empty page', async () => {
    const fixed = await renderScreen(() => (
      <DataTable columns={[{ id: 'id', header: 'ID', cell: (row) => row.id }]}
        rows={[{ id: 'one' }]} keyField="id" pagination={{ page: 1, pageSize: 20 }}
        pageSizes={[]} onPaginationChange={vi.fn()} />
    ));
    expect(fixed.container.querySelector('select')).toBeNull();
    await fixed.unmount();
    // A page that does not pass its sizes (like /audit, fixed at 20) gets no selector either.
    const byDefault = await renderScreen(() => (
      <DataTable columns={[{ id: 'id', header: 'ID', cell: (row) => row.id }]}
        rows={[{ id: 'one' }]} keyField="id" pagination={{ page: 0, pageSize: 20, hasMore: true }}
        onPaginationChange={vi.fn()} />
    ));
    expect(byDefault.container.querySelector('select')).toBeNull();
    await byDefault.unmount();
    await renderScreen(() => (
      <DataTable<{ id: string }> columns={[{ id: 'id', header: 'ID', cell: (row) => row.id }]}
        rows={[]} keyField="id" pagination={{ page: 1, pageSize: 20 }} onPaginationChange={vi.fn()} />
    ));
    expect(getButton(/^(Página )?anterior$/i).hasAttribute('disabled')).toBe(false);
  });
});
