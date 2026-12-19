import { expect, it } from 'vitest';
import { Input } from '@tricigo/ui/Input';
import { getField, renderScreen } from '@tricigo/screen-test/dom';

// Android reads a field's text (its value, or its placeholder while it is empty) instead of
// accessibilityLabel: TalkBack said "Triciclo Eléctrico", never "Modelo" (TG-315). It also reads
// the label the field is linked to, so each field has to point at its own. jsdom speaks nothing:
// this checks the link, and TalkBack was listened to on an emulator.

/** The text of the element the field names as its label. */
function labelOf(field: HTMLElement): string | null {
  const id = field.getAttribute('aria-labelledby');
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

it('links each field to its own visible label', async () => {
  await renderScreen(() => (
    <>
      <Input label="Modelo" placeholder="Triciclo Eléctrico" error="El modelo es obligatorio" />
      <Input label="Año" placeholder="2024" />
      <Input label="Chapa" value="P000001" onChangeText={() => {}} />
    </>
  ));
  expect(labelOf(getField('Triciclo Eléctrico'))).toBe('Modelo');
  expect(labelOf(getField('2024'))).toBe('Año');
  expect(labelOf(getField('Chapa'))).toBe('Chapa');
});

it('leaves a field without a visible label named by its placeholder', async () => {
  await renderScreen(() => <Input placeholder="Buscar" />);
  const field = getField('Buscar');
  expect(field.hasAttribute('aria-labelledby')).toBe(false);
  expect(field.getAttribute('aria-label')).toBe('Buscar');
});
