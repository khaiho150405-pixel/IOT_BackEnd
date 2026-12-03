import { createContext, useContext, useId, useRef } from 'react';
import type { ComponentProps, KeyboardEvent } from 'react';
import { cn } from '../../lib/utils';

/**
 * shadcn/ui Tabs (new-york look) without the Radix package: controlled `value`/`onValueChange`,
 * roving focus with ←/→/Home/End, and the ARIA tabs pattern (tablist, tab, tabpanel).
 */
interface TabsContextValue { value: string; onValueChange: (value: string) => void; baseId: string }
const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs(): TabsContextValue {
  const context = useContext(TabsContext);
  if (!context) throw new Error('Tabs parts must be inside <Tabs>');
  return context;
}

const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_');

function Tabs({ value, onValueChange, className, ...props }: Omit<ComponentProps<'div'>, 'onChange'> & { value: string; onValueChange: (value: string) => void }) {
  const baseId = useId();
  return (
    <TabsContext.Provider value={{ value, onValueChange, baseId }}>
      <div data-slot="tabs" className={cn('flex min-w-0 flex-col gap-2', className)} {...props} />
    </TabsContext.Provider>
  );
}

function TabsList({ className, onKeyDown, ...props }: ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    const tabs = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)') ?? [])];
    const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const next = event.key === 'ArrowRight' ? tabs[(index + 1) % tabs.length] : event.key === 'ArrowLeft' ? tabs[(index - 1 + tabs.length) % tabs.length] :
      event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : undefined;
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.click();
  };
  return (
    <div ref={ref} data-slot="tabs-list" role="tablist" onKeyDown={move}
      className={cn('inline-flex w-fit max-w-full items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground', className)} {...props} />
  );
}

function TabsTrigger({ value, className, ...props }: Omit<ComponentProps<'button'>, 'value'> & { value: string }) {
  const tabs = useTabs();
  const selected = tabs.value === value;
  return (
    <button type="button" role="tab" data-slot="tabs-trigger" id={`${tabs.baseId}-tab-${safe(value)}`}
      aria-selected={selected} aria-controls={`${tabs.baseId}-panel-${safe(value)}`} tabIndex={selected ? 0 : -1}
      data-state={selected ? 'active' : 'inactive'} onClick={() => tabs.onValueChange(value)}
      className={cn(
        'inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] max-md:min-h-11 pointer-coarse:min-h-11',
        'hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-4',
        className,
      )}
      {...props} />
  );
}

function TabsContent({ value, className, ...props }: Omit<ComponentProps<'div'>, 'value'> & { value: string }) {
  const tabs = useTabs();
  if (tabs.value !== value) return null;
  return (
    <div role="tabpanel" data-slot="tabs-content" id={`${tabs.baseId}-panel-${safe(value)}`} aria-labelledby={`${tabs.baseId}-tab-${safe(value)}`}
      className={cn('min-w-0 flex-1 outline-none', className)} {...props} />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
