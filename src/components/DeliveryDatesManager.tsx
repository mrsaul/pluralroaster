import { useEffect, useState, forwardRef, useImperativeHandle } from "react";
import type { RefreshHandle } from "@/lib/sectionRefresh";
import { format, parseISO, isAfter, startOfDay } from "date-fns";
import { fr } from "date-fns/locale";
import { Plus, Trash2, Star } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

type DeliveryDate = {
  id: string;
  date: string;
  is_default: boolean;
};

export const DeliveryDatesManager = forwardRef<RefreshHandle>(function DeliveryDatesManager(_props, ref) {
  const { toast } = useToast();
  const [dates, setDates] = useState<DeliveryDate[]>([]);
  const [loading, setLoading] = useState(true);
  const [newDate, setNewDate] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const { data, error } = await supabase
      .from("delivery_dates")
      .select("id, date, is_default")
      .order("date", { ascending: true });
    if (error) {
      toast({ title: "Impossible de charger les dates de livraison", variant: "destructive" });
      return;
    }
    setDates(data ?? []);
    setLoading(false);
  }

  useEffect(() => { void load(); }, []);

  // Actualiser: reload quietly (no loading state, no own toast); keep the dates on failure.
  useImperativeHandle(ref, () => ({
    refresh: async () => {
      const { data, error } = await supabase
        .from("delivery_dates")
        .select("id, date, is_default")
        .order("date", { ascending: true });
      if (error) return false;
      setDates(data ?? []);
      setLoading(false);
      return true;
    },
  }), []);

  async function addDate() {
    if (!newDate) return;
    setSaving(true);
    const { error } = await supabase
      .from("delivery_dates")
      .insert({ date: newDate, is_default: false });
    setSaving(false);
    if (error) {
      toast({ title: "Impossible d'ajouter la date", description: error.message, variant: "destructive" });
      return;
    }
    setNewDate("");
    void load();
  }

  async function removeDate(id: string) {
    const { error } = await supabase.from("delivery_dates").delete().eq("id", id);
    if (error) {
      toast({ title: "Impossible de supprimer la date", variant: "destructive" });
      return;
    }
    void load();
  }

  async function setDefault(id: string) {
    // Clear existing default, then set new one
    const { error: clearError } = await supabase
      .from("delivery_dates")
      .update({ is_default: false })
      .neq("id", "00000000-0000-0000-0000-000000000000"); // update all
    if (clearError) {
      toast({ title: "Impossible de modifier la date par défaut", variant: "destructive" });
      return;
    }
    const { error } = await supabase
      .from("delivery_dates")
      .update({ is_default: true })
      .eq("id", id);
    if (error) {
      toast({ title: "Impossible de définir la date par défaut", variant: "destructive" });
      return;
    }
    void load();
  }

  async function clearDefault(id: string) {
    const { error } = await supabase
      .from("delivery_dates")
      .update({ is_default: false })
      .eq("id", id);
    if (error) {
      toast({ title: "Impossible de retirer la date par défaut", variant: "destructive" });
      return;
    }
    void load();
  }

  const today = startOfDay(new Date());
  const upcoming = dates.filter((d) => !isAfter(today, parseISO(d.date)));
  const past = dates.filter((d) => isAfter(today, parseISO(d.date)));

  if (loading) {
    return <div className="text-sm text-muted-foreground py-8 text-center">Loading…</div>;
  }

  return (
    <div className="space-y-6 max-w-md">
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border bg-muted/40">
          <h3 className="text-sm font-medium text-foreground">Prochaines dates de livraison</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Les clients ne voient que ces dates lorsqu'ils commandent. La date par défaut est présélectionnée.
          </p>
        </div>

        {upcoming.length === 0 ? (
          <p className="text-sm text-muted-foreground px-4 py-6 text-center">
            Aucune date à venir — ajoutez-en une ci-dessous.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {upcoming.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium text-foreground">
                    {format(parseISO(d.date), "EEE d MMM yyyy", { locale: fr })}
                  </span>
                </div>
                <button
                  onClick={() => d.is_default ? void clearDefault(d.id) : void setDefault(d.id)}
                  title={d.is_default ? "Retirer la date par défaut" : "Définir par défaut"}
                  className={cn(
                    "flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border transition-colors",
                    d.is_default
                      ? "bg-primary/10 border-primary/30 text-primary font-medium"
                      : "bg-card border-border text-muted-foreground hover:border-primary/40 hover:text-primary"
                  )}
                >
                  <Star className={cn("w-3 h-3", d.is_default && "fill-current")} />
                  {d.is_default ? "Par défaut" : "Définir par défaut"}
                </button>
                <button
                  onClick={() => void removeDate(d.id)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="px-4 py-3 border-t border-border bg-muted/20 flex gap-2">
          <Input
            type="date"
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            min={format(today, "yyyy-MM-dd")}
            className="text-sm"
          />
          <Button
            size="sm"
            disabled={!newDate || saving}
            onClick={() => void addDate()}
          >
            <Plus className="w-3.5 h-3.5 mr-1" />
            Ajouter
          </Button>
        </div>
      </div>

      {past.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border bg-muted/40">
            <h3 className="text-sm font-medium text-muted-foreground">Dates passées</h3>
          </div>
          <div className="divide-y divide-border">
            {past.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-3 opacity-50">
                <span className="flex-1 text-sm text-muted-foreground line-through">
                  {format(parseISO(d.date), "EEE d MMM yyyy", { locale: fr })}
                </span>
                <button
                  onClick={() => void removeDate(d.id)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});
