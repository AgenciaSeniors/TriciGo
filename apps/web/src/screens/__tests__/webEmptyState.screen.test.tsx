import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { WebEmptyState } from '@/components/WebEmptyState';

it('leaves room for long empty-state titles and descriptions when text grows', () => {
  // jsdom cannot measure layout or parse every CSS math function. Check the
  // server declarations here and the real widths in docs/qa/tg17/web-empty-state.
  const html = renderToString(
    <WebEmptyState title="No tienes notificaciones" description="Aquí verás las actualizaciones de tus viajes y promociones." />,
  );
  const root = document.createElement('div');
  root.innerHTML = html;
  const panel = root.firstElementChild!;
  expect(panel.getAttribute('style')).toContain('padding:3rem min(3vw, 1rem)');
  expect(panel.getAttribute('style')).toContain('overflow-wrap:anywhere');
  expect(panel.querySelector('h2')?.getAttribute('style')).toContain('font-size:clamp(1rem, 10vw, var(--text-xl))');
  expect(panel.querySelector('a,button')).toBeNull();
});

it('keeps the destination of a wrapped link', async () => {
  await renderScreen(() => (
    <WebEmptyState title="Sin comprobantes todavía" action={{ label: 'Ir a recargar', href: '/wallet#wallet-recharge' }} />
  ));
  const link = document.querySelector('a')!;
  expect(link.style.maxWidth).toBe('100%');
  expect(link.style.paddingInline).toBe('min(6vw, var(--space-lg))');
  expect(link.getAttribute('href')).toBe('/wallet#wallet-recharge');
  expect(link.textContent).toBe('Ir a recargar');
  expect(document.querySelector('button')).toBeNull();
});

it('keeps the in-page action a button that fires once per press', async () => {
  const onClick = vi.fn();
  const label = 'Criar viagem recorrente';
  await renderScreen(() => (
    <WebEmptyState title="Você não tem viagens recorrentes" action={{ label, onClick }} />
  ));
  const button = getButton(label);
  expect(button.style.maxWidth).toBe('100%');
  expect(button.style.paddingInline).toBe('min(6vw, var(--space-lg))');
  expect(button.getAttribute('type')).toBe('button');
  expect(onClick).not.toHaveBeenCalled();
  await press(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('renders the existing empty-state icons as distinct decorations without extra spoken text', () => {
  const drawings = new Set<string>();
  for (const icon of ['⏰', '🔁', '🚧', '⚠️', '📋', '🔍', '🔔', '🚗', '💰', '📄', '🎚️', '👥']) {
    const root = document.createElement('div');
    root.innerHTML = renderToString(<WebEmptyState icon={icon} title="Sin resultados" description="Inténtalo de nuevo." />);
    expect(root.textContent).toBe('Sin resultadosInténtalo de nuevo.');
    const drawing = root.querySelector('svg');
    expect(drawing?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(drawing?.getAttribute('focusable')).toBe('false');
    expect(root.querySelector('[tabindex],a,button')).toBeNull();
    drawings.add(drawing!.innerHTML);
  }
  expect(drawings.size).toBe(12);
});

it('falls back to the default drawing for an unknown icon', () => {
  const render = (icon?: string) => renderToString(<WebEmptyState icon={icon} title="Sin resultados" />);
  expect(render('unknown')).toBe(render());
});

it('puts the empty title directly below the page heading in the outline', async () => {
  const { container } = await renderScreen(() => (
    <main>
      <h1>Historial de viajes</h1>
      <WebEmptyState icon="🚗" title="Sin viajes todavía" />
    </main>
  ));
  expect([...container.querySelectorAll('h1,h2,h3')].map((h) => h.tagName)).toEqual(['H1', 'H2']);
});
