// ============================================================
// TG-104: read the shared header, the screen gutter and the section labels off
// a rendered screen. react-native-web ignores className, so everything here is
// read from the inline styles the shared pieces (@tricigo/ui ScreenHeader,
// Screen, ScreenTitle, SectionLabel) set.
// ============================================================

import { getButton } from './dom';

const pt = (v: string) => parseFloat(v) || 0;

export interface SharedHeaderReading {
  /** Width and height of the back button's visible face. */
  circle: [number, number];
  /** Minimum height of the line the button and the title share. */
  lineMinHeight: number;
  /** The text on that line besides the button (the title). */
  title: string;
  /** Font family of the title. */
  titleFont: string;
}

/**
 * The shared header of the screen, found by its back button. Throws when the
 * screen has no back button with that label.
 */
export function readSharedHeader(backLabel = 'Volver'): SharedHeaderReading {
  const button = getButton(backLabel);
  const face = button.firstElementChild as HTMLElement | null;
  const line = button.parentElement as HTMLElement;
  const titleEl = [...line.querySelectorAll<HTMLElement>('[role="heading"], div[dir], span')]
    .find((el) => el.textContent && !button.contains(el) && el.style.fontFamily) ?? null;
  return {
    circle: [pt(face?.style.width ?? ''), pt(face?.style.height ?? '')],
    lineMinHeight: pt(line.style.minHeight),
    title: titleEl?.textContent ?? '',
    titleFont: titleEl?.style.fontFamily ?? '',
  };
}

/** Every element drawn in the shared section label type (JetBrains Mono caps). */
export function sectionLabels(): string[] {
  return [...document.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.style.fontFamily.includes('JetBrainsMono_600SemiBold') && el.style.textTransform === 'uppercase')
    .map((el) => el.textContent ?? '');
}
