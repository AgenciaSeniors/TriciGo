import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { HistoryFilters, type HistoryFilterState } from '@tricigo/ui/HistoryFilters';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const t = (key: string) => tr(key, { ns: 'driver' });
const labels = {
  filters: t('trips_history.filters'),
  all: t('trips_history.all_statuses'),
  completed: t('trips_history.completed'),
  canceled: t('trips_history.canceled'),
  serviceType: t('trips_history.service_type'),
  paymentMethod: t('trips_history.payment_method'),
  clearFilters: t('trips_history.clear_filters'),
};
const moto = t('onboarding.moto');
const cash = t('common.cash');

function Filters({ dark }: { dark: boolean }) {
  const [filters, setFilters] = useState<HistoryFilterState>({});
  return (
    <HistoryFilters
      dark={dark}
      filters={filters}
      onFilterChange={setFilters}
      labels={labels}
      serviceTypes={[{ value: 'moto_standard', label: moto }]}
      paymentMethods={[{ value: 'cash', label: cash }]}
    />
  );
}

function radio(name: string) {
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'))
    .find(el => el.getAttribute('aria-label') === name);
  if (!item) throw new Error(`Missing radio: ${name}`);
  return item;
}

describe.each([false, true])('history filters with dark=%s', dark => {
  it('moves the checked status and restores All when filters are cleared', async () => {
    await renderScreen(() => <Filters dark={dark} />);
    await press(getButton(labels.filters));
    const states = () => [labels.all, labels.completed, labels.canceled]
      .map(label => radio(label).getAttribute('aria-checked'));

    expect(states()).toEqual(['true', 'false', 'false']);
    await press(radio(labels.canceled));
    expect(states()).toEqual(['false', 'false', 'true']);
    await press(getButton(labels.clearFilters));
    expect(states()).toEqual(['true', 'false', 'false']);
  });

  it('reports checked service and payment choices independently when reopened', async () => {
    await renderScreen(() => <Filters dark={dark} />);
    await press(getButton(labels.filters));
    await press(getButton(labels.serviceType));
    await press(radio(moto));
    await press(getButton(labels.paymentMethod));
    await press(radio(cash));

    await press(getButton(moto));
    expect(radio(moto).getAttribute('aria-checked')).toBe('true');
    await press(radio(moto));
    await press(getButton(labels.serviceType));
    expect(radio(moto).getAttribute('aria-checked')).toBe('false');
    await press(getButton(cash));
    expect(radio(cash).getAttribute('aria-checked')).toBe('true');
  });
});
