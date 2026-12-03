import { useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

interface RefreshButtonProps {
  /** Resolves true on success, false on failure (the caller keeps its data). */
  onRefresh: () => Promise<boolean>;
  lastUpdated?: Date | null;
  /** "icon": phone header square; "full": desktop outline button with freshness. */
  variant: "icon" | "full";
  className?: string;
}

/** "Actualiser": spins while reloading, ignores taps meanwhile, toasts on failure. */
export function RefreshButton({ onRefresh, lastUpdated, variant, className }: RefreshButtonProps) {
  const { toast } = useToast();
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);

  const handleClick = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    let ok = false;
    try {
      ok = await onRefresh();
    } catch {
      ok = false;
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
    if (!ok) toast({ title: "Échec de l'actualisation", variant: "destructive" });
  };

  const icon = <RefreshCw className={cn("w-4 h-4", running && "animate-spin")} />;

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={running}
        aria-busy={running}
        aria-label="Actualiser"
        className={cn(
          "w-9 h-9 flex items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-60",
          className,
        )}
      >
        {icon}
      </button>
    );
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void handleClick()}
      disabled={running}
      aria-busy={running}
      aria-label="Actualiser"
      className={cn("gap-2", className)}
    >
      {icon}
      Actualiser
      {lastUpdated && (
        <span className="text-[10px] text-muted-foreground font-normal ml-1">
          {formatDistanceToNow(lastUpdated, { addSuffix: true, locale: fr })}
        </span>
      )}
    </Button>
  );
}
