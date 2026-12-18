// ============================================================
// The rider's cancel sheet with a driver on the way (TG-114).
//
// 1. It names the driver who is coming, and it shows what cancelling now does
//    to the rider's rating before the reasons, not only after one is picked.
//    The rule stays the server's preview (more than 120 s after the driver
//    accepted lowers the rating; the first late cancel is forgiven), read
//    through cancelPenaltyNotice.
// 2. Keeping the ride ("Volver") is the main action; "Sí, cancelar" is a text
//    button, no longer a solid red one.
// 3. Feeling unsafe is not one more reason in the list: it has its own block,
//    with a button to the safety options and its own way to cancel, which
//    still sends the `safety` code (never penalized, 00486).
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import type { CancellationRatingImpact } from '@tricigo/types';
import { getButton, getByText, isDisabled, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

// The two actions differ by weight. react-native-web drops the nativewind
// classes, so this stand-in for the button shows the variant it was given.
vi.mock('@tricigo/ui/Button', async () => {
  const { Pressable, Text } = await import('react-native');
  return {
    Button: ({ title, variant = 'primary', onPress, disabled, loading }: {
      title: string;
      variant?: string;
      onPress?: () => void;
      disabled?: boolean;
      loading?: boolean;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        testID={`button-${variant}`}
        onPress={onPress}
        disabled={disabled || loading}
      >
        <Text>{title}</Text>
      </Pressable>
    ),
  };
});

import { CancelRideSheet } from '@/components/CancelRideSheet';
import { CancelSearchSheet } from '@/components/CancelSearchSheet';

const LATE: CancellationRatingImpact = {
  rating_penalized: true,
  is_grace: false,
  cancel_count_24h: 1,
  rating_value: 3,
  stars_before: 4.8,
  stars_after: 4.6,
};

const FREE: CancellationRatingImpact = {
  rating_penalized: false,
  is_grace: true,
  cancel_count_24h: 0,
  rating_value: null,
  stars_before: 4.8,
  stars_after: 4.8,
};

const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...options });

async function openSheet(over: Partial<React.ComponentProps<typeof CancelRideSheet>> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  const onSafety = vi.fn();
  await renderScreen(CancelRideSheet, {
    visible: true,
    onClose,
    onConfirm,
    onSafety,
    isLoading: false,
    ratingImpact: LATE,
    previewLoading: false,
    rideStatus: 'driver_en_route',
    driverName: 'Ana Pérez',
    ...over,
  });
  return { onConfirm, onClose, onSafety };
}

/** The radio whose text is `label`. */
function radio(label: string): HTMLElement {
  return getByText(label).closest('[role="radio"]') as HTMLElement;
}

describe('rider cancel sheet: who is coming and what cancelling does', () => {
  it('names the driver and shows the rating drop before any reason is picked', async () => {
    await openSheet();

    expect(t('ride.cancel_driver_coming_named', { name: 'Ana Pérez' })).toBe('Ana Pérez viene en camino');
    const text = screenText();
    expect(text).toContain('Ana Pérez viene en camino');
    expect(text).toContain(t('ride.cancel_rating_drop'));
    expect(text).toContain('4.8');
    expect(text).toContain('4.6');
    // Above the reasons, so the rider reads it before choosing one.
    expect(text.indexOf(t('ride.cancel_rating_drop'))).toBeLessThan(text.indexOf(t('ride.cancel_reason_label')));
  });

  it('says there is no penalty, before the reasons, when the server projects none', async () => {
    await openSheet({ ratingImpact: FREE });

    const text = screenText();
    expect(text).toContain(t('ride.cancel_no_penalty'));
    expect(text.indexOf(t('ride.cancel_no_penalty'))).toBeLessThan(text.indexOf(t('ride.cancel_reason_label')));
    expect(text).not.toContain(t('ride.cancel_rating_drop'));
  });

  it('names a driver who is waiting at the pickup, and falls back without a name', async () => {
    await openSheet({ rideStatus: 'arrived_at_pickup' });
    expect(screenText()).toContain(t('ride.cancel_driver_waiting_named', { name: 'Ana Pérez' }));
  });

  it('says "Tu conductor" when the driver name has not loaded', async () => {
    await openSheet({ rideStatus: 'accepted', driverName: null });
    expect(screenText()).toContain(t('ride.cancel_driver_coming'));
  });
});

describe('rider cancel sheet: the actions', () => {
  it('makes "Volver" the one main action and "Sí, cancelar" a text button', async () => {
    const { onClose, onConfirm } = await openSheet();

    const back = getButton(t('ride.cancel_go_back'));
    const cancel = getButton(t('ride.cancel_confirm'));
    expect(back.getAttribute('data-testid')).toBe('button-primary');
    expect(cancel.getAttribute('data-testid')).toBe('button-ghost');
    expect(document.querySelectorAll('[data-testid="button-primary"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="button-danger"]')).toHaveLength(0);

    await press(back);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('cancels with the reason picked, and only once one is picked', async () => {
    const { onConfirm } = await openSheet();

    expect(isDisabled(getButton(t('ride.cancel_confirm')))).toBe(true);
    await press(radio(t('ride.cancel_reason_changed_plans')));
    await press(getButton(t('ride.cancel_confirm')));

    expect(onConfirm).toHaveBeenCalledWith('changed_plans');
  });
});

describe('rider cancel sheet: feeling unsafe', () => {
  it('is not one more reason in the list', async () => {
    await openSheet();

    const reasons = Array.from(document.querySelectorAll('[role="radio"]')).map((el) => el.textContent);
    expect(reasons).not.toContain(t('ride.cancel_reason_safety'));
    expect(screenText()).not.toContain(t('ride.cancel_reason_safety'));
    expect(screenText()).toContain(t('ride.cancel_safety_title'));
  });

  it('has its own button to the safety options, which does not cancel', async () => {
    const { onSafety, onConfirm } = await openSheet();

    await press(getButton(t('ride.cancel_safety_options')));

    expect(onSafety).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('still cancels for safety, with the same reason code and no penalty', async () => {
    const { onConfirm } = await openSheet();

    await press(radio(t('ride.cancel_safety_reason')));
    expect(screenText()).toContain(t('ride.cancel_no_penalty_safety'));
    expect(screenText()).not.toContain(t('ride.cancel_rating_drop'));
    await press(getButton(t('ride.cancel_confirm')));

    expect(onConfirm).toHaveBeenCalledWith('safety');
  });
});


describe('search cancellation sheet', () => {
  it('makes keeping the search the main action and cancels only on confirmation', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    await renderScreen(CancelSearchSheet, { visible: true, isLoading: false, onConfirm, onClose });
    expect(screenText()).toContain(t('ride.cancel_search_msg'));
    const keep = getButton(t('ride.keep_searching'));
    const cancel = getButton(t('ride.cancel_search_confirm'));
    expect(keep.getAttribute('data-testid')).toBe('button-primary');
    expect(cancel.getAttribute('data-testid')).toBe('button-ghost');
    expect(screenText()).not.toContain(t('ride.cancel_reason_label'));
    expect(onConfirm).not.toHaveBeenCalled();
    await press(keep);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await press(cancel);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('disables both actions while cancellation is being sent', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    await renderScreen(CancelSearchSheet, { visible: true, isLoading: true, onConfirm, onClose });
    expect(isDisabled(getButton(t('ride.keep_searching')))).toBe(true);
    expect(isDisabled(getButton(t('ride.cancel_search_pending')))).toBe(true);
    await press(getButton(t('ride.cancel_search_pending')));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
