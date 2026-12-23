import { afterEach, expect, it, vi } from 'vitest';
import { renderScreen, press, screenText } from '@tricigo/screen-test/dom';
import i18n from 'i18next';
import BookError from '@/app/book/error';

// jsdom has no layout: these check the rules that let the actions wrap at
// enlarged text sizes. The browser matrix of TG-350 measures the real edges.
afterEach(async () => {
  await i18n.changeLanguage('es');
  vi.restoreAllMocks();
});

async function showError(language: string) {
  await i18n.changeLanguage(language);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const reset = vi.fn();
  await renderScreen(BookError, { error: new Error('boom'), reset });
  return reset;
}

it.each([
  ['es', ['Recargar página', 'Reintentar']],
  ['en', ['Reload page', 'Retry']],
  ['pt', ['Recarregar página', 'Tentar novamente']],
])('keeps both recovery actions inside the page in %s', async (language, labels) => {
  const reset = await showError(language);
  const buttons = Array.from(document.querySelectorAll('button'));
  expect(buttons.map(button => button.textContent)).toEqual(labels);

  const container = buttons[0]!.parentElement!.parentElement!;
  expect(container.style.paddingInline).toBe('min(2rem, 5vw)');
  expect(container.style.maxWidth).toBe('100%');

  const row = buttons[0]!.parentElement!;
  expect(row.style.flexWrap).toBe('wrap');
  expect(row.style.justifyContent).toBe('center');
  expect(row.style.maxWidth).toBe('100%');

  for (const button of buttons) {
    expect(button.style.maxWidth).toBe('100%');
    expect(button.style.paddingInline).toBe('min(1.5rem, 4vw)');
    expect(button.style.whiteSpace).toBe('normal');
    expect(button.style.overflowWrap).toBe('break-word');
  }

  expect(reset).not.toHaveBeenCalled();
  await press(buttons[1]!);
  expect(reset).toHaveBeenCalledTimes(1);
  expect(screenText()).not.toContain('boom');
});
