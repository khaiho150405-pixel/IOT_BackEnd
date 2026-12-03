import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/** shadcn/ui Separator (decorative; no Radix needed). */
function Separator({ className, orientation = 'horizontal', ...props }: ComponentProps<'div'> & { orientation?: 'horizontal' | 'vertical' }) {
  return (
    <div data-slot="separator" role="none" data-orientation={orientation}
      className={cn('shrink-0 bg-border', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)} {...props} />
  );
}

export { Separator };
