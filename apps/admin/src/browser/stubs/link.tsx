// next/link for the fixture: a real link that notes where it goes instead of leaving.
import type { ComponentProps } from 'react';
import { go } from './navigation';

export default function Link({ href, prefetch: _prefetch, onClick, ...rest }: ComponentProps<'a'> & { href: string; prefetch?: boolean }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        go(href);
      }}
    />
  );
}
