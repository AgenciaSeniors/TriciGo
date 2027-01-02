// The booking fields that live apart from the page: big enough for a finger, and readable (TG-18).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ReactElement } from 'react';
import { deliveryVehicleOptions } from '@tricigo/utils';
import { DeliveryVehiclePicker, packageSpecsFromForm } from '../components/DeliveryVehiclePicker';
import { ScheduleRideField } from '../components/ScheduleRideField';
import { WalletShortNotice } from '../components/WalletShortNotice';

const css = (file: string) => readFileSync(join(__dirname, '..', 'components', file), 'utf8');

/** The px of `property` in the rule of `selector`. */
function px(selector: string, property: string): number {
  const rules = css('booking-fields.css') + css('part-card.css');
  const at = rules.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  const body = rules.slice(at, rules.indexOf('}', at));
  return Number(new RegExp(`[\\s;]${property}: (\\d+)px;`).exec(body)?.[1] ?? 0);
}

async function draw(element: ReactElement): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => { createRoot(host).render(element); });
  return host;
}

describe('booking fields', () => {
  it('the hour of a ride for later: the whole line ticks the box, and the field is 48 px', async () => {
    const onChange = vi.fn();
    const host = await draw(<ScheduleRideField scheduled value="" onChange={onChange} />);
    const box = host.querySelector<HTMLInputElement>('label.schedule-toggle input')!;
    await act(async () => { host.querySelector<HTMLElement>('label.schedule-toggle span')!.click(); });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(box.type).toBe('checkbox');
    expect(px('.schedule-toggle', 'min-height')).toBeGreaterThanOrEqual(44);
    expect(px('.schedule-toggle input', 'width')).toBeGreaterThanOrEqual(24);
    // The mark goes on the orange: black in both themes. With accent-color the browser draws it white in light.
    const rules = css('booking-fields.css');
    const checked = rules.slice(rules.indexOf('.schedule-toggle input:checked {')).split('\n}')[0]!;
    expect(checked).toContain('background-color: var(--primary)');
    expect(checked).toContain("stroke='%23000'");
    expect(rules).not.toContain('accent-color:');
    // No hour yet: the reason is tied to the field, and marked at its side.
    const field = host.querySelector('.schedule-when input')!;
    expect(px('.schedule-when input', 'min-height')).toBeGreaterThanOrEqual(44);
    const note = document.getElementById(field.getAttribute('aria-describedby')!)!;
    expect([note.getAttribute('role'), note.className]).toEqual(['alert', 'part-error']);
  });

  it('the vehicle of a delivery: its price reads under its name, and one that cannot take the package says why', async () => {
    const specs = packageSpecsFromForm({ estimated_weight_kg: '200', package_length_cm: '', package_width_cm: '', package_height_cm: '', package_category: '' });
    const caps = (['moto', 'auto'] as const).map((type) => ({
      type, maxWeightKg: type === 'moto' ? 20 : 300, maxLengthCm: null, maxWidthCm: null, maxHeightCm: null, acceptedCategories: [], availableCount: 2,
    }));
    const host = await draw(
      <DeliveryVehiclePicker selected="auto_standard" onSelect={() => undefined} lang="es" priceFor={() => '1,450 CUP'} noVehicleFitsText="Ninguno"
        options={deliveryVehicleOptions(caps, specs).filter((o) => o.type === 'moto' || o.type === 'auto')} />,
    );
    const [moto, auto] = Array.from(host.querySelectorAll<HTMLButtonElement>('button.delivery-vehicle'));
    expect(auto!.querySelector('small')?.textContent).toBe('1,450 CUP');
    expect(auto!.getAttribute('aria-pressed')).toBe('true');
    expect(moto!.disabled).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Moto');
    // Disabled is said with the text and the outline, not by fading the words under 4.5:1.
    expect(moto!.style.opacity).toBe('');
    expect(px('.delivery-vehicle', 'min-height')).toBeGreaterThanOrEqual(44);
  });

  it('a short balance: one main action, both 44 px or more', async () => {
    const host = await draw(<WalletShortNotice onRecharge={() => undefined} onPayCash={() => undefined} />);
    const buttons = Array.from(host.querySelectorAll('[role="alert"] button.part-btn'));
    expect(buttons).toHaveLength(2);
    expect(buttons.filter((b) => b.classList.contains('part-btn--primary'))).toHaveLength(1);
    expect(px('.part-btn', 'min-height')).toBeGreaterThanOrEqual(44);
  });
});
