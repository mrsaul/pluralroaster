import { Button } from "@/components/ui/button";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface OrderToDelete {
  id: string;
  client_name: string | null;
  total_price: number;
  sellsy_invoice_id: string | null;
}

interface OrderDeleteConfirmProps {
  /** Open when set. */
  order: OrderToDelete | null;
  /** Bottom sheet with thumb-sized buttons on phones; dialog elsewhere. */
  mobile: boolean;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const TITLE = "Supprimer la commande ?";

/** Delete confirmation; cannot be closed while the delete is running. */
export function OrderDeleteConfirm({ order, mobile, deleting, onCancel, onConfirm }: OrderDeleteConfirmProps) {
  const onOpenChange = (open: boolean) => {
    if (!open && !deleting) onCancel();
  };
  const blockWhileDeleting = (e: Event) => {
    if (deleting) e.preventDefault();
  };

  const lines = order && (
    <div className="space-y-1 text-sm">
      <p className="font-medium text-foreground tabular-nums">
        {`#${order.id.slice(0, 8).toUpperCase()} · ${order.client_name ?? "ce client"} · €${order.total_price.toFixed(2)}`}
      </p>
      <p className="text-muted-foreground">Cette action est irréversible.</p>
      {order.sellsy_invoice_id && (
        <p className="font-medium text-brand-orange-700 dark:text-amber-300">⚠ Sa facture reste dans Sellsy.</p>
      )}
    </div>
  );

  const confirmLabel = deleting ? "Suppression…" : "Supprimer";

  if (mobile) {
    return (
      <Sheet open={Boolean(order)} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="rounded-t-2xl px-5 pt-1 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          onEscapeKeyDown={blockWhileDeleting}
          onPointerDownOutside={blockWhileDeleting}
          onInteractOutside={blockWhileDeleting}
        >
          <SheetHeader className="pr-10 text-left">
            <SheetTitle>{TITLE}</SheetTitle>
            <SheetDescription asChild>{lines}</SheetDescription>
          </SheetHeader>
          <div className="mt-5 flex flex-col gap-2">
            <Button
              variant="destructive"
              className="w-full min-h-12 text-base"
              disabled={deleting}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
            <Button
              variant="outline"
              className="w-full min-h-12 text-base"
              disabled={deleting}
              onClick={onCancel}
            >
              Annuler
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <AlertDialog open={Boolean(order)} onOpenChange={onOpenChange}>
      <AlertDialogContent onEscapeKeyDown={blockWhileDeleting}>
        <AlertDialogHeader>
          <AlertDialogTitle>{TITLE}</AlertDialogTitle>
          <AlertDialogDescription asChild>{lines}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" disabled={deleting} onClick={onCancel}>Annuler</Button>
          <Button variant="destructive" disabled={deleting} onClick={onConfirm}>{confirmLabel}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
