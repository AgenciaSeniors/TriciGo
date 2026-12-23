// TG-336: at 360 dp the Settings row read "Método de pago predeter...Efectivo":
// the label was cut to one line and glued to its value. The label now wraps and
// the value keeps a gap and at most ~half the row. jsdom cannot measure the
// truncation, so this checks the props that produce it (device check pending).
import type { ReactNode } from 'react';
import { i18n } from '@tricigo/i18n';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { ProfileRow, VALUE_SLOT } from '@/components/profile/ProfileRow';

const texts = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('@tricigo/ui/Text', async original => {
  const mod = await original<typeof import('@tricigo/ui/Text')>();
  const Real = mod.Text as unknown as (p: Record<string, unknown>) => ReactNode;
  return { ...mod, Text: (p: Record<string, unknown>) => { texts.push(p); return <Real {...p} />; } };
});

it.each(['es', 'en', 'pt'])('lets the default payment label wrap, apart from its value, in %s', async lng => {
  await i18n.changeLanguage(lng);
  const t = i18n.getFixedT(lng, 'common');
  const label = t('profile.payment_method');
  const value = t('payment.cash');
  texts.length = 0;
  await renderScreen(() => <ProfileRow icon="card-outline" label={label} value={value} onPress={vi.fn()} />);
  const labelText = texts.find(p => p.children === label);
  const valueText = texts.find(p => p.children === value);
  expect(labelText, 'label').toBeTruthy();
  expect(valueText, 'value').toBeTruthy();
  // The full label shows: no single-line cut.
  expect(labelText!.numberOfLines).toBeUndefined();
  // The value shrinks before it pushes into the label, with a gap between them.
  expect(valueText!.numberOfLines).toBe(1);
  expect((valueText!.style as { flexShrink?: number }).flexShrink).toBe(1);
  expect(VALUE_SLOT.marginLeft).toBeGreaterThanOrEqual(8);
  expect(VALUE_SLOT.maxWidth).toBe('45%');
});
