import type { ReactNode } from "react";

/**
 * Page title row used at the top of every (app) page. A long unbroken name in the title or description wraps, and the
 * actions never take more than the row's width (the currency switch then scrolls inside itself).
 */
export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] leading-tight font-extrabold tracking-tight wrap-anywhere text-foreground">{title}</h1>
        {description && <p className="mt-1 max-w-[75ch] text-sm text-pretty wrap-anywhere text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full min-w-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
