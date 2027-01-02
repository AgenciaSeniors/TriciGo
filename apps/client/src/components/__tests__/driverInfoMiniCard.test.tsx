import { expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { MAP_THEME } from '@tricigo/utils';
import { themeStore } from '@/stores/theme.store';
import { DriverInfoMiniCard } from '../DriverInfoMiniCard';

const search = { drivers: [], isSearching: true, fareDisplay: '2,500 CUP', etaLabel: '~16 min' };

it.each(['es', 'en', 'pt'])('lets fare and duration wrap as whole groups in %s', async language => {
  await i18n.changeLanguage(language);
  const t = i18n.getFixedT(language, 'rider');
  await renderScreen(DriverInfoMiniCard, search);

  const fare = getByText(t('ride.estimated_fare')).parentElement!;
  const duration = getByText(t('ride.trip_duration_label')).parentElement!;
  expect(fare.contains(getByText(search.fareDisplay))).toBe(true);
  expect(duration.contains(getByText(search.etaLabel))).toBe(true);
  const footer = fare.parentElement!;
  expect(duration.parentElement).toBe(footer);

  // jsdom cannot measure native glyphs. Check that the groups can wrap
  // and that Yoga does not start the fare at a zero flex basis.
  expect(getComputedStyle(footer).flexDirection).toBe('row');
  expect(getComputedStyle(footer).flexWrap).toBe('wrap');
  expect(getComputedStyle(fare).flexGrow).not.toBe('1');
  expect(getComputedStyle(fare).flexBasis).not.toMatch(/^0(%|px)?$/);
  expect(getComputedStyle(fare).maxWidth).toBe('100%');
  expect(getComputedStyle(duration).maxWidth).toBe('100%');
});

it('allows a break between the old and current amounts when the duration is absent', async () => {
  await renderScreen(DriverInfoMiniCard, { ...search, fareOriginalDisplay: '3,000 CUP', etaLabel: null });
  const prices = getByText(search.fareDisplay).parentElement!;
  expect(getByText('3,000 CUP').parentElement).toBe(prices);
  expect(getComputedStyle(prices).flexWrap).toBe('wrap');
  expect(screenText()).not.toContain(i18n.t('ride.trip_duration_label', { ns: 'rider' }));
});

it('keeps the duration alone for a delivery with no fare', async () => {
  await renderScreen(DriverInfoMiniCard, { ...search, isDelivery: true, fareDisplay: null });
  expect(screenText()).toContain(search.etaLabel);
  expect(screenText()).not.toContain(i18n.t('ride.estimated_fare', { ns: 'rider' }));
});

it.each(['light', 'dark'] as const)('its pickup has the colour of the pin on the map above it (%s)', async theme => {
  themeStore.setState({ resolvedScheme: theme });
  try {
    await renderScreen(DriverInfoMiniCard, { ...search, pickupAddress: 'Prado e/ Dragones y San José' });
    const dot = document.querySelector('[data-testid="summary-pickup-dot"]')!;
    const pin = document.createElement('i');
    pin.style.backgroundColor = MAP_THEME[theme].pickup.disc;
    expect(getComputedStyle(dot).backgroundColor).toBe(pin.style.backgroundColor);
  } finally {
    themeStore.setState({ resolvedScheme: 'light' });
  }
});
