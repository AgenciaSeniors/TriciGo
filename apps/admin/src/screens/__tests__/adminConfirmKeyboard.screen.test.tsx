import { expect, it, vi } from 'vitest';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';

function keydown(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  document.activeElement!.dispatchEvent(event);
  return event.defaultPrevented;
}

it.each([
  { input: false, disabled: false },
  { input: false, disabled: true },
  { input: true, disabled: false },
  { input: true, disabled: true },
])('wraps Tab at both dialog boundaries (input $input, disabled $disabled)', async ({ input, disabled }) => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  await renderScreen(() => (
    <>
      <button>Behind</button>
      <AdminConfirmModal
        open title="Test" message="Example" cancelLabel="Back" confirmLabel="Continue"
        onCancel={onCancel} onConfirm={onConfirm} confirmDisabled={disabled}
        onInputChange={input ? vi.fn() : undefined}
      />
    </>
  ));
  const cancel = getButton('Back');
  const first = input ? document.querySelector('input')! : cancel;
  const last = disabled ? cancel : getButton('Continue');
  expect(document.activeElement).toBe(cancel);

  first.focus();
  expect(keydown('Tab', { shiftKey: true })).toBe(true);
  expect(document.activeElement).toBe(last);
  expect(keydown('Tab')).toBe(true);
  expect(document.activeElement).toBe(first);
  expect(onCancel).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();

  if (first !== last) {
    // Interior steps should use the browser's normal Tab order.
    expect(keydown('Tab')).toBe(false);
    last.focus();
    expect(keydown('Tab', { shiftKey: true })).toBe(false);
  }
  expect(keydown('Tab', { ctrlKey: true })).toBe(false);
  keydown('Escape');
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
});

it('recovers from lost focus and removes the keyboard handler on unmount', async () => {
  const screen = await renderScreen(() => (
    <AdminConfirmModal open title="Test" message="Example" cancelLabel="Back" confirmDisabled
      onCancel={vi.fn()} onConfirm={vi.fn()} />
  ));
  const cancel = getButton('Back');
  cancel.blur();
  expect(document.activeElement).toBe(document.body);
  expect(keydown('Tab')).toBe(true);
  expect(document.activeElement).toBe(cancel);
  await screen.unmount();
  expect(keydown('Tab')).toBe(false);
});

it('keeps Tab inside while the focused confirmation becomes disabled', async () => {
  await renderScreen(() => (
    <AdminConfirmModal open title="Test" message="Example" cancelLabel="Back" confirmLabel="Continue"
      onCancel={vi.fn()} onConfirm={vi.fn()} />
  ));
  const confirm = getButton('Continue') as HTMLButtonElement;
  confirm.focus();
  // Chromium can still report the disabled button as focused for the next keydown.
  confirm.disabled = true;
  expect(document.activeElement).toBe(confirm);
  expect(keydown('Tab')).toBe(true);
  expect(document.activeElement).toBe(getButton('Back'));
});
