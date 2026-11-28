import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { mandateBadgeLabel } from "@/lib/mandateAdmin";
import type { MandateState } from "../../supabase/functions/_shared/mandate-state";

interface MandateBadgeProps {
  state: MandateState | null | undefined;
  reason?: "unlinked" | "unchecked" | null;
  exempt?: boolean | null;
  className?: string;
}

/** Admin alert badge. Renders nothing for signed or exempt companies. */
export function MandateBadge({ state, reason, exempt, className }: MandateBadgeProps) {
  const label = mandateBadgeLabel(state, exempt === true);
  if (!label) return null;
  return (
    <Badge
      variant="outline"
      title={reason === "unlinked" ? "Client non lié à Sellsy" : undefined}
      className={cn(
        "text-[10px] whitespace-nowrap",
        state === "missing"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-amber-500/50 bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
        className,
      )}
    >
      {label}
    </Badge>
  );
}
