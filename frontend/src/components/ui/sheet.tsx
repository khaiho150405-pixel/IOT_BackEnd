import { useEffect, useId, useRef } from 'react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/utils';

/**
 * shadcn/ui Sheet (new-york look) without the Radix package: a native modal <dialog> (focus stays
 * inside, the page behind is inert, Esc closes), opened from a side. Controlled with
 * `open`/`onOpenChange`; a click on the backdrop or the × closes it; focus returns to what was
 * focused before. Where showModal() is missing (jsdom) it falls back to the `open` attribute.
 */
type Side = 'right' | 'left' | 'bottom' | 'top';

const SIDES: Record<Side, string> = {
  right: 'inset-y-0 right-0 left-auto h-dvh max-h-none w-[min(28rem,100vw)] max-w-none border-l',
  left: 'inset-y-0 left-0 right-auto h-dvh max-h-none w-[min(28rem,100vw)] max-w-none border-r',
  bottom: 'inset-x-0 bottom-0 top-auto w-full max-w-none max-h-[85dvh] rounded-t-xl border-t',
  top: 'inset-x-0 top-0 bottom-auto w-full max-w-none max-h-[85dvh] rounded-b-xl border-b',
};

interface SheetProps extends Omit<ComponentProps<'dialog'>, 'open' | 'title'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side?: Side;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
}

function Sheet({ open, onOpenChange, side = 'right', title, description, footer, className, children, ...props }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (!open) return undefined;
    opener.current = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); } else dialog.setAttribute('open', '');
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = overflow;
      if (typeof dialog.close === 'function' && dialog.open) dialog.close(); else dialog.removeAttribute('open');
      opener.current?.focus?.();
    };
  }, [open]);

  const backdrop = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) onOpenChange(false); };
  return (
    <dialog ref={ref} data-slot="sheet" data-side={side} aria-labelledby={open ? titleId : undefined}
      onCancel={event => { event.preventDefault(); onOpenChange(false); }} onClick={backdrop}
      className={cn(
        'fixed m-0 flex-col gap-0 overflow-hidden border-0 bg-card p-0 text-card-foreground shadow-lg open:flex backdrop:bg-black/50',
        SIDES[side], className,
      )}
      {...props}>
      {open && (
        <>
          <div data-slot="sheet-header" className="flex items-start gap-3 border-b px-4 py-3">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <h2 id={titleId} data-slot="sheet-title" className="text-base font-semibold">{title}</h2>
              {description && <p data-slot="sheet-description" className="text-sm text-muted-foreground">{description}</p>}
            </div>
            <button type="button" data-slot="button" aria-label="Đóng" onClick={() => onOpenChange(false)}
              className="-me-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>
          <div data-slot="sheet-body" className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 py-4">{children}</div>
          {footer && <div data-slot="sheet-footer" className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

export { Sheet };
