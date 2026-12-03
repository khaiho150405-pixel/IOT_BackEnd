import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

/** shadcn/ui Table. The scroll container can be named and focusable for wide tables. */
function Table({ className, containerProps, ...props }: ComponentProps<'table'> & { containerProps?: ComponentProps<'div'> }) {
  const { className: containerClassName, ...container } = containerProps ?? {};
  return (
    <div data-slot="table-container" className={cn('relative w-full overflow-x-auto', containerClassName)} {...container}>
      <table data-slot="table" className={cn('w-full caption-bottom text-sm', className)} {...props} />
    </div>
  );
}

function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...props} />;
}

function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" className={cn('[&_tr:last-child]:border-0', className)} {...props} />;
}

function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return <tr data-slot="table-row" className={cn('border-b transition-colors hover:bg-muted', className)} {...props} />;
}

function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th data-slot="table-head" className={cn('h-10 px-3 text-left align-middle font-medium whitespace-nowrap text-foreground', className)} {...props} />
  );
}

function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td data-slot="table-cell" className={cn('px-3 py-2 align-middle whitespace-nowrap', className)} {...props} />;
}

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell };
