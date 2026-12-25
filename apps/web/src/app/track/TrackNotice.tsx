// A message of the ride: news ("El conductor está llegando"), a warning, or a question that waits
// for an answer. One look for all of them; the state is the mark at its side, and the words keep the
// page's text color (each one was drawn by hand, with its own tint and an emoji).

import type { ReactNode } from 'react';

interface TrackNoticeProps {
  tone?: 'neutral' | 'warning' | 'danger' | 'success';
  title: ReactNode;
  children?: ReactNode;
  /** The answers. */
  actions?: ReactNode;
  /** `status` for news, `alert` for something that needs the person now. */
  role?: 'status' | 'alert';
  testId?: string;
}

export function TrackNotice({ tone = 'neutral', title, children, actions, role, testId }: TrackNoticeProps) {
  return (
    <div className="track-card track-notice" data-tone={tone} role={role} data-testid={testId}>
      <p className="track-notice-title">{title}</p>
      {children && <div className="track-notice-body">{children}</div>}
      {actions && <div className="track-buttons">{actions}</div>}
    </div>
  );
}
