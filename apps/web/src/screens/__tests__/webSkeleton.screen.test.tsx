import { act } from 'react';
import { expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen } from '@tricigo/screen-test/dom';
import { WebSkeletonCard, WebSkeletonList } from '@/components/WebSkeleton';
import { LegalPageLoading } from '@/components/LegalPageLoading';

it.each([
  ['es', 1, 'Cargando...'],
  ['en', 3, 'Loading...'],
  ['pt', 4, 'Carregando...'],
] as const)('shows one readable status for a list in %s', async (language, count, label) => {
  await i18n.changeLanguage(language);
  const { container } = await renderScreen(() => <WebSkeletonList count={count} />);
  const statuses = container.querySelectorAll('[role="status"]');
  expect(statuses).toHaveLength(1);
  expect(statuses[0].closest('[aria-hidden="true"]')).toBeNull();
  expect(container.textContent).toBe(label);
  expect(statuses[0].textContent).toBe(label);
  expect(container.children).toHaveLength(count);
  expect(statuses[0].querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelectorAll('[tabindex],button,a')).toHaveLength(0);
});

it('updates the pending status on a language change without duplicating it', async () => {
  const { container } = await renderScreen(WebSkeletonList);
  const status = container.querySelector('[role="status"]');
  expect(status?.textContent).toBe('Cargando...');
  await act(async () => { await i18n.changeLanguage('pt'); });
  expect(container.querySelector('[role="status"]')).toBe(status);
  expect(container.textContent).toBe('Carregando...');
});

it('does not create a status for zero cards, a standalone card or a legal placeholder', async () => {
  const { container } = await renderScreen(() => (
    <>
      <WebSkeletonList count={0} />
      <WebSkeletonCard />
      <LegalPageLoading title="Documento" message="Leyendo el documento" />
    </>
  ));
  expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Leyendo el documento');
});
