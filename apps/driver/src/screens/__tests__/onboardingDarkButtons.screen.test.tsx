// ============================================================
// Driver onboarding (app/onboarding/review.tsx and personal-info.tsx): the screens
// are always dark, so a disabled button keeps the dark disabled colours even when
// the phone is in light mode (TG-100). Without forceDark it turned into a light
// grey pill on the dark page.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authService } from '@tricigo/api';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { getButton, isDisabled, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import ReviewScreen from '../../../app/onboarding/review';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';

const WAIT_MS = 2000;
const dark = buttonDisabledColors.dark;

function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** The fill of a button and the colour of its label, as the screen draws them. */
function colours(button: HTMLElement, title: string) {
  const label = [...button.querySelectorAll<HTMLElement>('*')].find((el) => el.textContent === title && !el.children.length);
  if (!label) throw new Error(`no label "${title}" inside the button`);
  return { fill: getComputedStyle(button).backgroundColor, label: getComputedStyle(label).color };
}

beforeEach(() => {
  useOnboardingStore.getState().reset();
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez', phone: null } as never);
});

describe('onboarding: disabled buttons on the always-dark screens use the dark colours', () => {
  it('review: Submit while documents and terms are missing', async () => {
    await renderScreen(ReviewScreen);
    const title = tr('onboarding.submit', { ns: 'driver' });
    const submit = getButton(title);

    expect(isDisabled(submit)).toBe(true);
    expect(colours(submit, title)).toEqual({ fill: rgb(dark.fill), label: rgb(dark.label) });
  });

  it('personal info: Verify while the six-digit code is not typed yet', async () => {
    useOnboardingStore.setState({
      personalInfo: {
        full_name: 'Ana Pérez',
        phone: '+5355512345',
        email: '',
        identity_number: '85010112345',
        province: 'La Habana',
        municipality: 'Plaza de la Revolución',
        address: 'Calle 23 e/ L y M',
        has_criminal_record: false,
        criminal_record_details: '',
      },
    });
    vi.spyOn(authService, 'linkPhone').mockResolvedValue(undefined as never);
    await renderScreen(PersonalInfoScreen);

    await press(getButton(tr('next')));
    const title = tr('auth.verify');
    await waitFor(() => getButton(title), WAIT_MS);
    const verify = getButton(title);

    expect(authService.linkPhone).toHaveBeenCalledWith('+5355512345');
    expect(isDisabled(verify)).toBe(true);
    expect(colours(verify, title)).toEqual({ fill: rgb(dark.fill), label: rgb(dark.label) });
  });
});
