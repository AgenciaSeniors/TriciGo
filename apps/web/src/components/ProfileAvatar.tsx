'use client';

// The profile photo, the same on /profile and /profile/edit (TG-135, V39).
//
// Before, /profile drew the initial inside the gradient ring and /profile/edit a
// gray silhouette inside a flat orange border, so the avatar changed between
// the two pages.

import { useState, type CSSProperties } from 'react';
import { Icon } from './ui/Icon';

interface ProfileAvatarProps {
  url: string | null | undefined;
  /** For the initial, while there is no photo. Without a name it is a person, never a made-up letter. */
  name: string | null | undefined;
  style?: CSSProperties;
}

export function ProfileAvatar({ url, name, style }: ProfileAvatarProps) {
  const initial = name?.trim()[0]?.toUpperCase();
  // A photo that does not load (a slow line, a file that is gone) is the initial, not a broken picture.
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <div className="profile-avatar-ring" data-testid="profile-avatar" style={{ flexShrink: 0, marginBottom: 0, ...style }}>
      {url && url !== broken ? (
        <img src={url} alt="" onError={() => setBroken(url)} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
      ) : (
        <div
          aria-hidden="true"
          style={{
            width: '100%', height: '100%', borderRadius: '50%',
            background: 'var(--bg-light)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 'var(--text-2xl)', fontWeight: 700, color: 'var(--primary-text)',
          }}
        >
          {initial ?? <Icon name="person" size={34} />}
        </div>
      )}
    </div>
  );
}
