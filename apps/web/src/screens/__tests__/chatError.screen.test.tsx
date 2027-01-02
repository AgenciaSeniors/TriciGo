import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import ChatError from '@/app/chat/[rideId]/error';

describe.each([
  ['es', 'Error en el chat', 'Algo salió mal. Inténtalo de nuevo.', 'Reintentar'],
  ['en', 'Chat error', 'Something went wrong. Please try again.', 'Retry'],
  ['pt', 'Erro no chat', 'Algo deu errado. Tente novamente.', 'Tentar novamente'],
])('chat error in %s', (language, title, message, action) => {
  it('announces a translated recovery message without exception details', async () => {
    await i18n.changeLanguage(language);
    const error = Object.assign(new Error('internal-diagnostic'), { digest: 'internal-reference' });
    await renderScreen(() => <ChatError error={error} reset={vi.fn()} />);
    expect(screenText()).not.toContain(error.message);
    expect(screenText()).not.toContain(error.digest);
    expect(document.querySelector('main h1')?.textContent).toBe(title);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(message);
  });

  it('offers the localized retry action and calls the boundary reset once', async () => {
    await i18n.changeLanguage(language);
    const reset = vi.fn();
    await renderScreen(() => <ChatError error={new Error()} reset={reset} />);
    expect(reset).not.toHaveBeenCalled();
    await press(getButton(action));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

it('uses both theme variants of the shared brand image', async () => {
  await renderScreen(() => <ChatError error={new Error()} reset={vi.fn()} />);
  for (const theme of ['light', 'dark']) {
    const mark = document.querySelector(`img.theme-${theme}-only`);
    expect(mark?.getAttribute('alt')).toBe('TriciGo');
    expect(mark?.getAttribute('height')).toBe('28');
  }
});
