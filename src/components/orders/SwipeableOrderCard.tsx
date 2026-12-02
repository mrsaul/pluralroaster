import { useRef, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Width of the revealed "Supprimer" action (px). */
export const ACTION_WIDTH = 88;
/** Drag distance past which the card stays open (px). */
export const OPEN_THRESHOLD = 60;
/** Movement before the gesture locks to horizontal or vertical (px). */
const LOCK_DISTANCE = 8;
/** A click this soon after a swipe ends is the finger lifting, not a tap (ms). */
const CLICK_SWALLOW_MS = 500;

interface SwipeableOrderCardProps {
  /** Controlled by the parent so that only one card is open at a time. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Plain tap on a closed card. */
  onOpenOrder: () => void;
  /** Tap on the revealed "Supprimer" action. */
  onDelete: () => void;
  children: ReactNode;
  className?: string;
}

/**
 * Order card that slides left to reveal a "Supprimer" action (swipe left only).
 * Vertical movement is left to the page (touch-action: pan-y); the click that ends a
 * drag, or that closes an open card, never opens the order.
 */
export function SwipeableOrderCard({
  open,
  onOpenChange,
  onOpenOrder,
  onDelete,
  children,
  className,
}: SwipeableOrderCardProps) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const axis = useRef<"x" | "y" | null>(null);
  const dragged = useRef(false);
  const dragEndedAt = useRef(0);
  const [dragX, setDragX] = useState<number | null>(null);

  const base = open ? -ACTION_WIDTH : 0;
  const offset = dragX ?? base;

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    start.current = { x: t.clientX, y: t.clientY };
    axis.current = null;
    dragged.current = false;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!start.current) return;
    const t = e.touches[0];
    const dx = t.clientX - start.current.x;
    const dy = t.clientY - start.current.y;
    if (axis.current === null) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_DISTANCE) return;
      axis.current = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
    }
    if (axis.current === "y") return;
    dragged.current = true;
    setDragX(Math.max(-ACTION_WIDTH, Math.min(0, base + dx)));
  };

  const onTouchEnd = () => {
    if (dragged.current) dragEndedAt.current = Date.now();
    if (dragged.current && dragX !== null) {
      const shouldOpen = dragX < -OPEN_THRESHOLD;
      if (shouldOpen !== open) onOpenChange(shouldOpen);
    }
    setDragX(null);
    start.current = null;
    axis.current = null;
  };

  const onClick = () => {
    if (dragged.current) {
      dragged.current = false;
      // Swallow only the click that ends a swipe, not a later click (mouse, hybrid touch laptop).
      if (Date.now() - dragEndedAt.current < CLICK_SWALLOW_MS) return;
    }
    if (open) {
      onOpenChange(false);
      return;
    }
    onOpenOrder();
  };

  return (
    <div className={cn("relative overflow-hidden rounded-xl", className)}>
      <button
        type="button"
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(false);
          onDelete();
        }}
        className="absolute inset-y-0 right-0 flex flex-col items-center justify-center gap-1 bg-brand-coral text-brand-ink select-none"
        style={{ width: ACTION_WIDTH }}
      >
        <Trash2 className="w-5 h-5" />
        <span className="text-xs font-semibold">Supprimer</span>
      </button>

      <div
        data-testid="swipeable-order-card"
        className="relative z-10"
        style={{
          touchAction: "pan-y",
          transform: `translateX(${offset}px)`,
          transition: dragX === null ? "transform 200ms ease" : "none",
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClick={onClick}
      >
        {children}
      </div>
    </div>
  );
}
