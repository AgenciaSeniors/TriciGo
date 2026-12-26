/**
 * ProfileScreenHeader — the back button and title of the driver's profile
 * sub-screens and the fleet forms.
 *
 * Since TG-104 it is `<ScreenHeader>`: one header for both apps, a 44 pt back
 * circle with the title on the same 44 pt line in the brand title type. It was
 * a 44 pt rounded square with an `h3` title, beside the rider's 40 pt circle.
 * The props stay as they were so the 18 callers do not change.
 */
import React from 'react';
import { ScreenHeader } from './ScreenHeader';

export interface ProfileScreenHeaderProps {
  title: string;
  onBack: () => void;
  /**
   * Optional content rendered on the right side of the row — typically
   * an action button (e.g. an "Edit" link).
   */
  rightSlot?: React.ReactNode;
  /**
   * Override the default back-button accessibility label. Callers
   * usually pass `t('common.back')` or equivalent.
   */
  backAccessibilityLabel?: string;
  /** Space under the header; see `ScreenHeader`. */
  marginBottom?: number;
}

export function ProfileScreenHeader({
  title,
  onBack,
  rightSlot,
  backAccessibilityLabel,
  marginBottom,
}: ProfileScreenHeaderProps) {
  return (
    <ScreenHeader
      title={title}
      onBack={onBack}
      rightAction={rightSlot}
      backLabel={backAccessibilityLabel}
      marginBottom={marginBottom}
    />
  );
}
