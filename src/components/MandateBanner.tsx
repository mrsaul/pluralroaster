import { Component, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Clock } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { useMandate, MANDATE_QUERY_KEY } from "@/hooks/useMandate";
import { requestMandateLink } from "@/services/mandate";

const DAY_MS = 24 * 60 * 60 * 1000;

function requestedRecently(iso: string | null): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && Date.now() - t < DAY_MS;
}

function MandateBannerInner() {
  const { data } = useMandate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);

  if (!data || data.exempt) return null;

  if (data.state === "pending") {
    return (
      <Alert className="border-brand-sand bg-brand-sand-100 dark:border-amber-800 dark:bg-amber-950/30">
        <Clock className="h-4 w-4 text-brand-orange-700 dark:text-amber-400" />
        <AlertDescription className="text-sm text-foreground">
          Votre mandat de prélèvement est en cours de validation.
        </AlertDescription>
      </Alert>
    );
  }

  if (data.state !== "missing") return null;

  const alreadyRequested = requested || requestedRecently(data.linkRequestedAt);

  const onClick = async () => {
    setBusy(true);
    try {
      const res = await requestMandateLink();
      if (res.result === "sent") {
        toast({ title: `Lien envoyé à ${res.recipient ?? ""}`.trim() });
        setRequested(true);
      } else if (res.result === "owner_notified") {
        toast({ title: "Demande envoyée, vous recevrez le lien par email très vite" });
        setRequested(true);
      } else if (res.result === "already_requested") {
        setRequested(true);
      }
      await queryClient.invalidateQueries({ queryKey: MANDATE_QUERY_KEY });
    } catch {
      toast({
        variant: "destructive",
        title: "Impossible d'envoyer la demande, réessayez.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert className="border-brand-sand bg-brand-sand-100 dark:border-amber-800 dark:bg-amber-950/30">
      <AlertTriangle className="h-4 w-4 text-brand-orange-700 dark:text-amber-400" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <AlertTitle>⚠ Mandat de prélèvement non signé</AlertTitle>
          <AlertDescription className="text-foreground">
            Il est obligatoire pour régler vos factures.
          </AlertDescription>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 self-start sm:self-auto"
          disabled={busy || alreadyRequested}
          onClick={onClick}
        >
          {alreadyRequested ? "Lien demandé aujourd'hui" : "Recevoir le lien de signature"}
        </Button>
      </div>
    </Alert>
  );
}

// The banner is informational: never let it break the catalog or checkout.
class BannerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function MandateBanner() {
  return (
    <BannerBoundary>
      <MandateBannerInner />
    </BannerBoundary>
  );
}

export default MandateBanner;
