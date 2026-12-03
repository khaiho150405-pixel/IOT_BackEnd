import type { ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import type { LinkProps } from 'react-router-dom';
import { buttonVariants } from '../components/ui/button-variants';
import { cn } from '../lib/utils';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
type Size = 'default' | 'sm' | 'lg' | 'icon';

/** The app's four variants on top of the shadcn/ui Button (src/components/ui/button.tsx). */
const SHADCN = { primary: 'default', secondary: 'outline', danger: 'destructive', ghost: 'ghost' } as const;

// "btn btn-<variant>" stays as a hook for feature stylesheets (e.g. `.rule-days .btn`); it has no style.
const className = (variant: Variant, size: Size, block?: boolean, extra?: string) =>
  cn(buttonVariants({ variant: SHADCN[variant], size }), 'btn', `btn-${variant}`, block && 'w-full', extra);

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  block?: boolean;
}

/** 36 px on desktop (sm 32, lg 40); at least 44 × 44 px on phones and touch screens (app.css). */
export function Button({ variant = 'secondary', size = 'default', block, className: extra, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} data-slot="button" className={className(variant, size, block, extra)} {...rest} />;
}

export function LinkButton({ variant = 'secondary', size = 'default', block, className: extra, ...rest }:
  LinkProps & { variant?: Variant; size?: Size; block?: boolean }) {
  return <Link data-slot="button" className={className(variant, size, block, extra)} {...rest} />;
}
