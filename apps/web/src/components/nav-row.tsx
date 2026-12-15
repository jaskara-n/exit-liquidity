import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

/** A row that links to a screen inside a tab (report card, clean-up, before buying…). */
export function NavRow({
  href,
  icon: Icon,
  title,
  description,
  className,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      data-slot="nav-row"
      className={cn(
        "group flex items-center gap-4 rounded-lg border border-border bg-card px-4 py-3.5 transition-colors hover:bg-surface-2",
        className,
      )}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-2 text-primary group-hover:bg-surface-3">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-muted-foreground">{description}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-faint" aria-hidden />
    </Link>
  );
}
