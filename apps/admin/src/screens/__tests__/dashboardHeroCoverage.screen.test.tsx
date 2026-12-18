// The home hero no longer shows the size of Cuba as if it were the service's
// coverage (TG-124): today the service runs mostly in La Habana.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardHero } from '@/components/dashboard/DashboardHero';

describe('DashboardHero coverage badge', () => {
  it('says where the service runs and makes no "16 provincias" claim', () => {
    const html = renderToStaticMarkup(<DashboardHero name="eduardo@tricigo.com" />);
    expect(html).not.toMatch(/16 provincias/);
    expect(html).not.toMatch(/168 municipios/);
    expect(html).toContain('Servicio sobre todo en La Habana');
  });
});
