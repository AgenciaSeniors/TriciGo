import type { ReactNode } from 'react';

type SectionProps = {
  title: string;
  children: ReactNode;
  size?: 'default' | 'large';
};

/** A titled block of prose within a page that already has an h1. */
export function Section({ title, children, size = 'default' }: SectionProps) {
  return (
    <section className={size === 'large' ? 'content-section content-section--large' : 'content-section'}>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}
