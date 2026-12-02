import type { ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

const className = (variant: Variant, block?: boolean, extra?: string) =>
  ['btn', `btn-${variant}`, block ? 'btn-block' : '', extra ?? ''].filter(Boolean).join(' ');

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  block?: boolean;
}

/** At least 44 × 44 px (PLAN 3.3). */
export function Button({ variant = 'secondary', block, className: extra, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={className(variant, block, extra)} {...rest} />;
}

export function LinkButton({ variant = 'secondary', block, className: extra, ...rest }: LinkProps & { variant?: Variant; block?: boolean }) {
  return <Link className={className(variant, block, extra)} {...rest} />;
}
