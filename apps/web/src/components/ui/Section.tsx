import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

type SectionProps = {
  icon?: IconName;
  title: string;
  children: ReactNode;
  size?: 'default' | 'large';
};

/** A titled block of prose within a page that already has an h1. */
export function Section({ title, children, icon, size = 'default' }: SectionProps) {
  return (
    <section className={size === 'large' ? 'content-section content-section--large' : 'content-section'}>
      <h2>{icon && <Icon name={icon} size={22} />}{title}</h2>
      <div>{children}</div>
    </section>
  );
}
