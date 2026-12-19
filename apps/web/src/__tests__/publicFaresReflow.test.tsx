import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PublicFares } from '../components/PublicFares';
import { BANDS, bandLabel, fromLabel, vehicleLabel } from '../lib/public-fares';

const vehicles = ['moto_standard', 'auto_confort'].map((slug, index) => ({
  slug,
  freeWaitMinutes: 5,
  bands: BANDS.map((band, i) => ({ ...band, fromCup: 1250 + i + index })),
}));

// jsdom checks the rules. Browser measurements are in docs/qa/tg17/timetable-reflow.
it('lets populated schedules reflow with the font while keeping each time paired with its price', () => {
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <PublicFares table={{ vehicles }} maxBillableWaitMinutes={15} zoneMinimums={[]} />,
  );

  const tables = root.querySelectorAll('table');
  expect(tables).toHaveLength(vehicles.length);
  expect(tables[0].parentElement!.style.gridTemplateColumns).toContain('minmax(min(100%, 17rem), 1fr)');
  tables.forEach((table, index) => {
    expect(table.caption?.textContent).toBe(vehicleLabel(vehicles[index].slug));
    expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(2);
    expect(table.getAttribute('style')).toContain('overflow-wrap:normal');
    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(vehicles[index].bands.length);
    rows.forEach((row, i) => {
      const band = vehicles[index].bands[i];
      const price = row.querySelector<HTMLElement>('td[data-fare]')!;
      expect(row.querySelector('th[scope="row"]')?.textContent).toBe(bandLabel(band));
      expect(price.textContent).toBe(fromLabel(band.fromCup));
      expect(price.getAttribute('style')).not.toContain('white-space:nowrap');
    });
  });
});
