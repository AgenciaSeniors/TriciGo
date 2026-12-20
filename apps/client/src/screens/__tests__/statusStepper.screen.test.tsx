import { act, useState } from 'react';
import type { TextProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { StatusStepper } from '@tricigo/ui/StatusStepper';

// React Native Web renders aria-current but does not translate the native
// selected state. Observe the props at the native text boundary as well.
const labels = vi.hoisted(() => new Map<string, TextProps>());
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Text: (props: TextProps) => {
      if (typeof props.children === 'string') labels.set(props.children, props);
      return <rn.Text {...props} />;
    },
  };
});

it.each(['es', 'en', 'pt'])('marks only the current step without adding controls (%s)', async language => {
  const steps = ['personal_short', 'vehicle', 'docs', 'review'].map(key => ({
    key,
    label: i18n.t('onboarding.step_' + key, { lng: language, ns: 'driver' }),
  }));
  labels.clear();
  let move: (key: string) => void;
  function Registration() {
    const [current, setCurrent] = useState('personal_short');
    move = setCurrent;
    return <StatusStepper steps={steps} currentStep={current} />;
  }
  const { container } = await renderScreen(Registration);
  for (const key of ['personal_short', 'docs', 'vehicle', 'review', 'unknown']) {
    await act(async () => move(key));
    const active = steps.filter(step => step.key === key).map(step => step.label);
    expect([...labels.keys()]).toEqual(steps.map(step => step.label));
    expect([...labels].filter(([, props]) => props.accessibilityState?.selected).map(([text]) => text))
      .toEqual(active);
    expect(Array.from(container.querySelectorAll('[aria-current="step"]'), node => node.textContent))
      .toEqual(active);
    expect(container.querySelector('button, [role="button"]')).toBeNull();
  }
});

// jsdom cannot measure glyphs. Check what the native renderer is allowed
// to do when a translated label outgrows its column at large font sizes.
for (const { ns, variant, keys } of [
  {
    ns: 'rider',
    variant: 'light',
    keys: ['ride.step_searching', 'ride.status_accepted', 'ride.status_driver_en_route', 'delivery_trip.status_in_progress'],
  },
  {
    ns: 'driver',
    variant: 'dark',
    keys: ['onboarding.step_personal_short', 'onboarding.step_vehicle', 'onboarding.step_docs', 'onboarding.step_review'],
  },
] as const) {
  it.each(['es', 'en', 'pt'])(`lets ${ns} labels wrap at up to double size (%s)`, async language => {
    const steps = keys.map(key => ({ key, label: i18n.t(key, { lng: language, ns }) }));
    labels.clear();
    const { container } = await renderScreen(() => (
      <StatusStepper steps={steps} currentStep={keys[0]} variant={variant} />
    ));
    expect(container.querySelector('[aria-current="step"]')?.textContent).toBe(steps[0]?.label);
    expect([...labels.keys()]).toEqual(steps.map(step => step.label));
    for (const props of labels.values()) {
      expect(props.numberOfLines ?? 0).toBe(0);
      expect(props.allowFontScaling).not.toBe(false);
      expect(props.adjustsFontSizeToFit).not.toBe(true);
      expect(props.maxFontSizeMultiplier).toBe(2);
    }
  });
}
