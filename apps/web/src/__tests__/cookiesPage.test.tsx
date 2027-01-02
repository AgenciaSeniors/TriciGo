// ============================================================
// /cookies says what the site really stores (TG-16), and the
// Content-Security-Policy lets PostHog send its events.
//
// Before, /cookies said PostHog ran on the web, which was not true, and said
// nothing about a choice. Now PostHog runs only after "Aceptar", and the page
// lists what is stored without asking, what PostHog stores and how to take the
// consent back.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import nextConfig from '../../next.config';
import { POSTHOG_HOSTS } from '../lib/webAnalytics';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import CookiesPage from '../app/cookies/page';

const text = () => renderToString(<CookiesPage />).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('/cookies', () => {
  it('tells the essential storage apart from the analytics, which need consent', () => {
    const page = text();
    expect(page).toContain('Esenciales, siempre activas.');
    expect(page).toContain('Analítica, solo si la aceptas.');
    expect(page).toContain('Si no aceptas, PostHog no se carga.');
    expect(page).toMatch(/empiezan con (&quot;|"|«)ph_/);
    expect(page).toContain('Mapbox');
    expect(page).toContain('Sentry no guarda cookies en tu navegador.');
    // The suggestions cache, lib/rideShare.ts (TG-18) and lib/useSupportPhone.ts.
    expect(page).toContain('los destinos que te sugerimos, los viajes cuyo enlace compartiste y el teléfono de soporte;');
    // The notices of the browser, and /book starts with the payment of Settings (TG-18).
    expect(page).toContain('si activas los avisos en este navegador, la dirección que el navegador crea para recibirlos y una nota de qué sesión los activó. Se borran cuando los apagas o cierras la sesión;');
    expect(page).not.toContain('método de pago');
    expect(page).toContain('Última actualización: 2 de enero de 2027');
  });

  it('no longer says that PostHog always runs', () => {
    expect(text()).not.toContain('Para esto usamos PostHog (analítica de producto) y Sentry');
  });

  it('has the button to change the choice', () => {
    expect(renderToString(<CookiesPage />)).toMatch(/<button[^>]*>Cambiar mi elección<\/button>/);
  });
});

describe('Content-Security-Policy', () => {
  it('lets the page send events to the PostHog hosts it may use, and loads no PostHog script', async () => {
    const rules = (await nextConfig.headers!()) as { headers: { key: string; value: string }[] }[];
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy')!.value;
    const directive = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';
    for (const host of POSTHOG_HOSTS) expect(directive('connect-src')).toContain(host);
    expect(directive('script-src')).not.toContain('posthog');
  });
});
