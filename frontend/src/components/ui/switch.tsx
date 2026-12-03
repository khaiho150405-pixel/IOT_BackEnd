import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

type SwitchProps = Omit<ComponentProps<'button'>, 'onChange'> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/** The full row is a native button with switch semantics and a visible thumb. */
function Switch({ checked, onCheckedChange, children, className, ...props }: SwitchProps) {
  return (
    <button
      {...props}
      data-slot="switch"
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'group/switch flex min-h-11 w-full items-center justify-between gap-3 rounded-md border bg-card px-3 py-2 text-start text-sm font-medium',
        'hover:bg-muted focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
    >
      <span className="min-w-0">{children}</span>
      <span aria-hidden="true" className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {checked ? 'Bật' : 'Tắt'}
        <span data-slot="switch-track" className="flex h-5 w-9 items-center rounded-full border border-transparent bg-neutral-tone transition-colors group-aria-checked/switch:bg-primary">
          <span data-slot="switch-thumb" className="ml-0.5 size-3.5 rounded-full bg-card transition-transform group-aria-checked/switch:translate-x-4 group-aria-checked/switch:bg-primary-foreground" />
        </span>
      </span>
    </button>
  );
}

export { Switch };
