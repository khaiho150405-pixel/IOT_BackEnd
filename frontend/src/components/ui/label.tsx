import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/** shadcn/ui Label (a plain <label>; no Radix needed). */
function Label({ className, ...props }: ComponentProps<'label'>) {
  return <label data-slot="label" className={cn('flex items-center gap-2 text-sm leading-none font-medium select-none', className)} {...props} />;
}

export { Label };
