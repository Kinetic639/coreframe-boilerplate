"use client";

import type { ComponentProps, ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** A Start panel's "open the module" link: an icon at the right of its header. */
export function PanelIconLink({
  href,
  label,
  className,
  children,
}: {
  href: ComponentProps<typeof Link>["href"];
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={cn(
              "-my-1 ml-auto size-6 shrink-0 text-muted-foreground hover:text-foreground",
              className
            )}
          >
            <Link href={href} aria-label={label}>
              {children}
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
