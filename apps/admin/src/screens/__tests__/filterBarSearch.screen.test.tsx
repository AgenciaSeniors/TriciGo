import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { getButton, getField, press, queryAllButtons, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { FilterBar } from '@/components/data/FilterBar';

function SearchPair() {
  const [query, setQuery] = useState('Vedado');
  return (
    <>
      <FilterBar search={{ placeholder: 'Origen', value: '', onChange: () => {} }} />
      <FilterBar search={{ placeholder: 'Destino', value: query, onChange: setQuery }} />
      <button type="button" onClick={() => setQuery('')}>Restablecer</button>
    </>
  );
}

describe('FilterBar search', () => {
  it('keeps search semantics and reserves room for a single clear control', async () => {
    await renderScreen(SearchPair);
    const destination = getField('Destino');
    expect(destination.type).toBe('search');
    expect(destination.classList.contains('[&::-webkit-search-cancel-button]:hidden')).toBe(true);
    // As wide as the button that clears it: 44 px on a phone, 32 px from lg up.
    for (const room of ['pr-[44px]', 'lg:pr-[32px]']) expect(destination.classList.contains(room)).toBe(true);
    for (const size of ['w-[44px]', 'lg:w-[32px]']) expect(getButton('Limpiar búsqueda').classList.contains(size)).toBe(true);
    const clear = getButton('Limpiar búsqueda');
    await press(clear);
    expect(destination.value).toBe('');
    expect(queryAllButtons('Limpiar búsqueda')).toHaveLength(0);
    // With nothing to clear the room is for the placeholder, which was cut.
    expect(destination.classList.contains('pr-[12px]')).toBe(true);
    expect(destination.classList.contains('lg:pr-[32px]')).toBe(false);
  });

  it('returns focus to the search being cleared even after a second query', async () => {
    await renderScreen(SearchPair);
    const destination = getField('Destino');
    for (const next of ['Playa', 'Cerro']) {
      const clear = getButton('Limpiar búsqueda');
      clear.focus();
      await press(clear);

      expect(destination.value).toBe('');
      expect(queryAllButtons('Limpiar búsqueda')).toHaveLength(0);
      expect(document.activeElement === destination).toBe(true);
      await typeInto(destination, next);
      expect(destination.value).toBe(next);
    }
  });

  it('leaves focus on an external control when that control resets the search', async () => {
    await renderScreen(SearchPair);
    const reset = getButton('Restablecer');
    reset.focus();
    await press(reset);

    expect(getField('Destino').value).toBe('');
    expect(document.activeElement).toBe(reset);
  });
});
