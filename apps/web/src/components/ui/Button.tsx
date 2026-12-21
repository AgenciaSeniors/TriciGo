import type { ComponentPropsWithoutRef } from 'react';
import styles from './info.module.css';

interface ButtonProps extends ComponentPropsWithoutRef<'button'> {
  variant?: 'primary' | 'row';
}

export function Button({ type = 'button', variant = 'primary', className, ...props }: ButtonProps) {
  return (
    <button {...props} type={type} data-variant={variant}
      className={[styles.button, className].filter(Boolean).join(' ')} />
  );
}
