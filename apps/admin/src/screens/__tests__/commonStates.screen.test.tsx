// ============================================================
// Panel: the shared pieces say what happened, and nothing else (TG-15, TG-222).
//
// A list with no rows can mean four different things; a notice repeated by a poll must not pile up;
// an answer that arrives late belongs to a question nobody is asking any more. Sizes and the Tab key
// are in src/browser: jsdom has neither.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Star } from 'lucide-react';
import { advance, flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { DataTable } from '@/components/data/DataTable';
import type { PaginationState } from '@/components/data/DataTablePagination';
import { AdminToastProvider, useToast } from '@/components/ui/AdminToast';
import { SendGiftModal } from '@/components/ui/SendGiftModal';

interface Row { id: string; name: string }
const COLUMNS = [{ id: 'name', header: 'Nombre', primary: true, cell: (r: Row) => r.name }];
const NOTHING = 'Sin reseñas aún';
const NO_MATCH = 'Nada coincide con estos filtros';
const PAST_END = 'No hay más en esta lista';
const FAILED = 'La base no respondió';

describe('a list with no rows', () => {
  const clear = vi.fn();
  const paged = vi.fn();
  const List = (props: { filtered?: boolean; error?: string; loading?: boolean; page?: number }) => (
    <DataTable
      columns={COLUMNS}
      rows={[]}
      keyField="id"
      loading={props.loading}
      error={props.error}
      onRetry={() => {}}
      empty={{ icon: Star, title: NOTHING }}
      filtered={props.filtered}
      onClearFilters={clear}
      pagination={{ page: props.page ?? 0, pageSize: 20, total: 0 }}
      onPaginationChange={paged}
    />
  );
  const says = () => [NOTHING, NO_MATCH, PAST_END, FAILED].filter((text) => screenText().includes(text));

  it('nothing at all: the page says it in its own words', async () => {
    await renderScreen(List, {});
    expect(says()).toEqual([NOTHING]);
  });

  it('a filter is on: it says so and offers to clear it', async () => {
    await renderScreen(List, { filtered: true });
    expect(says()).toEqual([NO_MATCH]);
    await press(getButton('Limpiar filtros'));
    expect(clear).toHaveBeenCalledOnce();
  });

  it('past the last page: it offers the first one', async () => {
    await renderScreen(List, { page: 3, filtered: true });
    expect(says()).toEqual([PAST_END]);
    await press(getButton('Volver a la primera página'));
    expect(paged).toHaveBeenCalledWith(expect.objectContaining({ page: 0 }));
  });

  it('it could not be read: it says that and nothing about being empty', async () => {
    await renderScreen(List, { error: FAILED, filtered: true });
    expect(says()).toEqual([FAILED]);
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(FAILED);
    getButton('Reintentar');
  });

  it('it is still being read: it does not say anything of the above', async () => {
    await renderScreen(List, { loading: true, filtered: true });
    expect(says()).toEqual([]);
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Cargando');
  });
});

describe('a read that fails, is slow and is repeated', () => {
  it('keeps one banner through two failures, and an answer to the first question does not replace the second', async () => {
    const answers: { resolve: (rows: Row[]) => void; reject: (error: Error) => void }[] = [];
    function Page() {
      const [rows, setRows] = useState<Row[]>([]);
      const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
      const [page, setPage] = useState<PaginationState>({ page: 0, pageSize: 20, rowCount: 0 });
      const read = async () => {
        setState({ loading: true, error: null });
        try {
          setRows(await new Promise<Row[]>((resolve, reject) => answers.push({ resolve, reject })));
          setState({ loading: false, error: null });
        } catch (error) {
          setState({ loading: false, error: (error as Error).message });
        }
      };
      return (
        <>
          <button onClick={() => void read()}>Leer</button>
          <DataTable columns={COLUMNS} rows={rows} keyField="id" loading={state.loading} error={state.error} onRetry={() => void read()} pagination={page} onPaginationChange={setPage} />
        </>
      );
    }
    await renderScreen(Page);
    await press(getButton('Leer'));
    for (let i = 0; i < 2; i++) {
      answers.at(-1)!.reject(new Error(FAILED));
      await flush();
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
      await press(getButton('Reintentar'));
      // While it asks again, the old failure is gone.
      expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0);
    }
    answers.at(-1)!.resolve([{ id: 'r1', name: 'Yanelis' }]);
    await flush();
    expect(screenText()).toContain('Yanelis');
    expect(screenText()).not.toContain(FAILED);
  });
});

describe('the notices', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const LONG = 'No se pudo enviar el correo a esta persona porque su dirección no está confirmada. Pídele que abra el enlace que le mandamos y vuelve a intentarlo.';
  function Page() {
    const { showToast } = useToast();
    return (
      <>
        <button onClick={() => showToast('error', FAILED)}>Fallar</button>
        <button onClick={() => showToast('success', 'Guardado')}>Guardar</button>
        <button onClick={() => showToast('error', LONG)}>Explicar</button>
      </>
    );
  }
  const Screen = () => <AdminToastProvider><Page /></AdminToastProvider>;
  const layer = () => document.querySelector<HTMLElement>('[data-above-dialogs]')!;
  const times = (text: string) => screenText().split(text).length - 1;

  it('the same one again takes the place of the first and starts its time over', async () => {
    await renderScreen(Screen);
    await press(getButton('Fallar'));
    await advance(4_000);
    await press(getButton('Fallar'));
    expect(times(FAILED)).toBe(1);
    await advance(4_000);
    expect(times(FAILED)).toBe(1);
    await advance(1_500);
    expect(times(FAILED)).toBe(0);
  });

  it('a long one stays as long as it takes to read', async () => {
    await renderScreen(Screen);
    await press(getButton('Explicar'));
    await advance(9_000);
    expect(times(LONG)).toBe(1);
    await advance(LONG.length * 80);
    expect(times(LONG)).toBe(0);
  });

  it('it waits while the pointer is on it, and then leaves', async () => {
    await renderScreen(Screen);
    await press(getButton('Fallar'));
    await advance(3_000);
    // The layer lets the pointer through: it is over the notice.
    const notice = layer().querySelector('[role="alert"]')!;
    await act(async () => { notice.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
    await advance(20_000);
    expect(times(FAILED)).toBe(1);
    await act(async () => { notice.dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });
    await advance(6_000);
    expect(times(FAILED)).toBe(0);
  });

  it('an error interrupts and «Guardado» waits; each has its own way out, in Spanish', async () => {
    await renderScreen(Screen);
    await press(getButton('Guardar'));
    await press(getButton('Fallar'));
    expect(layer().querySelector('[role="alert"]')!.textContent).toContain(FAILED);
    expect(layer().querySelector('[role="status"]')!.textContent).toContain('Guardado');
    expect(queryAllButtons('Cerrar aviso')).toHaveLength(2);
    await press(queryAllButtons('Cerrar aviso')[0]!);
    expect([times(FAILED), times('Guardado')]).toEqual([0, 1]);
  });
});

describe('a manual gift', () => {
  it('a recipient found late is not the recipient of another code', async () => {
    const backend = installFakeSupabase();
    const pending: ((response: Response) => void)[] = [];
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => new Promise<Response>((resolve) => { pending.push(resolve); }));
    const send = vi.fn();
    await renderScreen(SendGiftModal, { open: true, loading: false, onConfirm: send, onCancel: () => {} });

    await typeInto(getField('Código del usuario'), 'YANELIS1');
    await press(getButton('Buscar'));
    // Another code while the first one is still on its way.
    await typeInto(getField('Código del usuario'), 'OSMANY22');
    pending[0]!(json([{ id: 'u-yanelis', full_name: 'Yanelis Pérez' }]));
    await flush();
    expect(screenText()).not.toContain('Yanelis Pérez');

    await typeInto(document.querySelector<HTMLInputElement>('input[type="number"]')!, '500');
    await typeInto(document.querySelector('textarea')!, 'Compensación por la espera');
    expect(isDisabled(getButton('Enviar regalo'))).toBe(true);
    await press(getButton('Enviar regalo'));
    expect(send).not.toHaveBeenCalled();
  });
});
