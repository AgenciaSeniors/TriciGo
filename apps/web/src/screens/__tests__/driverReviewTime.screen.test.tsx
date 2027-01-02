import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import ConductoresPage from '@/app/conductores/page';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

it('explains how to check a driver application without promising a turnaround', async () => {
  await renderScreen(ConductoresPage);
  const steps = document.querySelector('main > ol')?.textContent;
  expect(steps).not.toMatch(/rápido|menos de un minuto|\d+\s*(?:minuto|hora|día)/i);
  expect(steps).toContain('estado de tu solicitud');
});

it('answers the approval question with a next step for rejected documents', async () => {
  await renderScreen(ConductoresPage);
  const answer = getByText('¿Cuánto demora la aprobación?').closest('details')?.querySelector('p')?.textContent;
  expect(answer).not.toMatch(/\d+\s*(?:hora|día)|tiempo promedio/i);
  expect(answer).toContain('No hay un plazo fijo');
  expect(answer).toContain('Volver a subir documentos');
});
