import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Friendly placeholder for empty lists: title, optional description and call-to-action. The title is an `h2`, as the
 * empty state sits right under the page's `h1` wherever it is used today; inside a section that has its own `h2`, pass
 * `headingLevel={3}`. The level does not change the look.
 */
export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
  headingLevel = 2,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
      {icon && <div className="mb-3 text-muted-foreground">{icon}</div>}
      <Heading className="text-base font-semibold wrap-anywhere text-foreground">{title}</Heading>
      {description && <p className="mt-1 max-w-sm text-sm wrap-anywhere text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
