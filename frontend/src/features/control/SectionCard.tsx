import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardContent, CardDescription, CardFooter, CardHeader } from '../../components/ui/card';
import { cn } from '../../lib/utils';

interface Props {
  /** Id of the title; the section is labelled by it. */
  titleId: string;
  title: string;
  icon: LucideIcon;
  description?: ReactNode;
  /** Right side of the header (a badge or a small button). */
  action?: ReactNode;
  footer?: ReactNode;
  /** `compact` for secondary cards (diagnostics): smaller padding and title. */
  size?: 'default' | 'compact';
  /** Grid placement, set by the page that lays the cards out. */
  className?: string;
  contentClassName?: string;
  contentId?: string;
  /** Hides the body and footer (collapsed card), the header stays. */
  collapsed?: boolean;
  children?: ReactNode;
}

/**
 * One card of the room screen (shadcn Card): icon + title, optional action on the right, body,
 * optional footer. The card fills its grid cell, so cards in the same row are equally tall and the
 * footer sits at the bottom.
 */
export function SectionCard({
  titleId, title, icon: Icon, description, action, footer, size = 'default', className, contentClassName, contentId, collapsed, children,
}: Props) {
  const compact = size === 'compact';
  return (
    <section aria-labelledby={titleId} className={cn('flex min-w-0 flex-col', className)}>
      <Card className={cn('flex-1', compact ? 'gap-3 py-4' : 'gap-4')}>
        <CardHeader className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-1', compact && 'px-4')}>
          <div className="grid min-w-0 gap-1">
            <h3 id={titleId} className={cn('flex items-center gap-2 leading-tight font-semibold', compact ? 'text-sm' : 'text-base')}>
              <Icon aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} />
              {title}
            </h3>
            {description && <CardDescription>{description}</CardDescription>}
          </div>
          {action}
        </CardHeader>
        {children !== undefined && (
          <CardContent id={contentId} hidden={collapsed} className={cn('grid flex-1 content-start gap-3', compact && 'px-4', contentClassName)}>
            {children}
          </CardContent>
        )}
        {footer && !collapsed && (
          <CardFooter className={cn('flex-wrap gap-x-4 gap-y-1 border-t pt-4 text-xs text-muted-foreground', compact && 'px-4')}>
            {footer}
          </CardFooter>
        )}
      </Card>
    </section>
  );
}
