// ============================================================
// TG-104: the driver had five back buttons (ProfileScreenHeader's 44 pt rounded
// square, ScreenHeader's circle and three of its own). ProfileScreenHeader is
// now ScreenHeader: the same 44 pt circle, the title on the same 44 pt line, in
// the brand title type. react-native-web ignores className, so the checks read
// the inline styles the components set.
// ============================================================

import { describe, expect, it } from 'vitest';
import { getButton, getByText, renderScreen } from '@tricigo/screen-test/dom';
import { ProfileScreenHeader } from '@tricigo/ui/ProfileScreenHeader';

const pt = (v: string) => parseFloat(v) || 0;

describe('ProfileScreenHeader', () => {
  it('is the shared header: a 44 pt circle and the title on a 44 pt line', async () => {
    await renderScreen(ProfileScreenHeader, { title: 'Documentos', onBack: () => undefined });
    const button = getButton('Volver');
    const face = button.firstElementChild as HTMLElement;
    expect([pt(face.style.width), pt(face.style.height), pt(face.style.borderTopLeftRadius)]).toEqual([44, 44, 22]);
    const line = button.parentElement as HTMLElement;
    expect(pt(line.style.minHeight)).toBe(44);
    expect(line.contains(getByText('Documentos'))).toBe(true);
    expect(getByText('Documentos').style.fontFamily).toContain('BricolageGrotesque_700Bold');
  });

  it('keeps its own back label and right slot', async () => {
    await renderScreen(ProfileScreenHeader, {
      title: 'Vehículos',
      onBack: () => undefined,
      backAccessibilityLabel: 'Atrás',
      rightSlot: <span>Editar</span>,
    });
    const button = getButton('Atrás');
    expect((button.parentElement as HTMLElement).contains(getByText('Editar'))).toBe(true);
  });

  // Codex on #1609: `className="mb-4"` lost to the header's own 24 pt, and the screen never got the space it asked for.
  it.each([[undefined, 24], [14, 14], [0, 0]])('with marginBottom %s it leaves %s pt under it', async (marginBottom, space) => {
    await renderScreen(ProfileScreenHeader, { title: 'Contactos', onBack: () => undefined, marginBottom });
    expect(pt(getButton('Volver').parentElement!.parentElement!.style.marginBottom)).toBe(space);
  });
});
