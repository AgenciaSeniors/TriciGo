import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import DigestPage from '@/app/resumen-diario/baja/page';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tricigo/api', async original => ({
  ...(await original<typeof import('@tricigo/api')>()),
  getSupabaseClient: () => ({ functions: { invoke } }),
}));

const scheduled = '7:05 de la mañana, hora de Cuba';

beforeEach(async () => {
  const id = '00000000-0000-4000-8000-000000000032';
  window.history.replaceState(null, '', '/resumen-diario/baja#u=' + id + '&t=' + 'a'.repeat(64));
  invoke.mockResolvedValue({ data: { ok: true }, error: null });
  await renderScreen(DigestPage);
  await waitFor(() => expect(window.location.hash).toBe(''));
  expect(invoke).not.toHaveBeenCalled();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

it('gives the scheduled send time without promising arrival at seven', () => {
  expect(screenText()).toContain(scheduled);
  expect(screenText()).not.toContain('7:00');
});

it('keeps the same schedule after the recipient opts back in', async () => {
  await press(getButton('Dejar de recibir este resumen'));
  await press(getButton('Volver a recibirlo'));
  expect(invoke.mock.calls.map(([, options]) => options.body.action)).toEqual(['out', 'in']);
  expect(screenText()).toContain('Listo, lo vas a volver a recibir');
  expect(screenText()).toContain(scheduled);
  expect(screenText()).not.toContain('7:00');
});
