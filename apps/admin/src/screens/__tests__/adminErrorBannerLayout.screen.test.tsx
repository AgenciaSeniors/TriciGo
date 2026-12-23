import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';

it('allows the message and controls to wrap independently and keeps both buttons usable', async () => {
  const retry = vi.fn();
  const dismiss = vi.fn();
  const { container } = await renderScreen(() => (
    <AdminErrorBanner message="Unavailable" retryLabel="Try again" onRetry={retry} onDismiss={dismiss} />
  ));
  const alert = container.querySelector('[role="alert"]')!;
  const button = getButton('Try again');
  // jsdom cannot measure widths. The browser matrix in the TG-348 plan checks actual clipping.
  expect(alert.classList.contains('flex-wrap')).toBe(true);
  expect(button.parentElement?.classList.contains('flex-wrap')).toBe(true);
  await press(button);
  expect(retry).toHaveBeenCalledOnce();
  expect(dismiss).not.toHaveBeenCalled();
  await press(getButton('Dismiss error'));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(retry).toHaveBeenCalledOnce();
});

it('allows an unbroken error to fit without adding an empty row for absent controls', async () => {
  const message = 'x'.repeat(80);
  const { container } = await renderScreen(() => <AdminErrorBanner message={message} />);
  const alert = container.querySelector('[role="alert"]')!;
  expect(alert.querySelector('p')?.textContent).toBe(message);
  expect(alert.classList.contains('[overflow-wrap:anywhere]')).toBe(true);
  expect(alert.children).toHaveLength(1);
  expect(alert.querySelector('button')).toBeNull();
});
