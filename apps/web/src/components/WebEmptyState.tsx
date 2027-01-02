'use client';

import { Button, ButtonLink } from './ui/Button';
import { isIconName, type IconName } from './ui/Icon';
import { StateMessage } from './ui/StateMessage';

// The pages of /rides and /wallet name their icon with an emoji. It is drawn
// as the same line icon on every phone; only the title describes the state.
const FROM_EMOJI: Record<string, IconName> = {
  '⏰': 'alarm',
  '🔁': 'repeat',
  '🚧': 'barrier',
  '⚠️': 'warning',
  '🔍': 'search',
  '🔔': 'bell',
  '🚗': 'car',
  '💰': 'wallet',
  '📄': 'document',
  '🎚️': 'settings',
  '👥': 'people',
};

/** Nothing to list yet: what goes here and how to add the first one. A failed load is WebErrorState. */
export function WebEmptyState({ icon = 'clipboard', title, description, action }: {
  /** An icon of ui/Icon, or the emoji the older pages pass. */
  icon?: IconName | (string & {});
  title: string;
  description?: string;
  // `href` → link; `onClick` → button (for in-page actions like resetting a
  // filter or scrolling to a section). Provide one or the other.
  action?: { label: string; href?: string; onClick?: () => void };
}) {
  return (
    <StateMessage
      icon={isIconName(icon) ? icon : FROM_EMOJI[icon] ?? 'clipboard'}
      title={title}
      description={description}
    >
      {action && (action.onClick
        ? <Button look="primary" onClick={action.onClick}>{action.label}</Button>
        : <ButtonLink look="primary" href={action.href ?? '/'}>{action.label}</ButtonLink>)}
    </StateMessage>
  );
}
