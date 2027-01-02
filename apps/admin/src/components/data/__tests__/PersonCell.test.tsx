import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { PersonCell } from '../PersonCell';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const id = '12345678-0000-4000-8000-000000000001';

describe('PersonCell', () => {
  it.each([
    [{ full_name: 'Test Rider', phone: '555', email: 'test@example.com' }, 'Test Rider'],
    [{ full_name: ' ', phone: '555', email: 'test@example.com' }, '555'],
    [{ phone: null, email: 'test@example.com' }, 'test@example.com'],
    [{ email: 'phone_123@tricigo.app' }, '12345678…'],
    [null, '12345678…'],
  ] as const)('links the best available label for %j', async (person, label) => {
    await renderScreen(() => <PersonCell id={id} person={person} />);
    const link = document.querySelector('a');
    expect(link?.getAttribute('href')).toBe(`/users/${id}`);
    expect(link?.textContent).toContain(label);
    expect(link?.querySelector('[aria-hidden]')?.textContent).toBe(label[0]?.toUpperCase());
  });

  it('links a driver profile and translates the role inside the link', async () => {
    await renderScreen(() => <PersonCell id={id} driver person={{ full_name: 'Test Driver', role: 'driver' }} />);
    const link = document.querySelector(`a[href="/drivers/${id}"]`);
    expect(link?.textContent).toContain('Test Driver');
    expect(link?.textContent).toContain('Conductor');
  });

  it.each([null, '00000000-0000-0000-0000-000000000001'])('does not link a platform row (%s)', async (value) => {
    await renderScreen(() => <PersonCell id={value} />);
    expect(screenText()).toContain('Plataforma');
    expect(document.querySelector('a')).toBeNull();
  });
});
