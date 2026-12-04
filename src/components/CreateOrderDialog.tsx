import { useState, useMemo, useCallback, useEffect } from "react";
import { Plus, Minus, Trash2, Calendar as CalendarIcon } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/components/ui/use-toast";
import { useDraftPersistence } from "@/hooks/useDraftPersistence";
import { DraftBanner } from "@/components/DraftBanner";
import { useBeforeUnload } from "@/hooks/useBeforeUnload";
import { DEFAULT_COFFEE_VAT_RATE, withOrderItemDefaults } from "@/lib/orderUtils";
import { adminCoffeeLines, adminOrderItemRows, adminLinesToSnapshotItems, isBagVariant, lineGrossHT, linePricePerKg, lineQuantityKg, productRowName, type AdminLine } from "@/lib/adminOrderLines";
import { buildClientSnapshot } from "@/lib/clientSnapshot";
import { tierRulesFromRow, describeRules, type TierRulesRow } from "@/lib/tierRules";
import { LOBERZ_PRODUCT_NAME, LOBERZ_SKU, computeOrderBreakdown, deliveryRowFor } from "@/lib/pricing";
import { PriceBreakdown } from "@/components/PriceBreakdown";

export type SimpleClient = {
  /** Company UUID — always unique, used as the Select identifier */
  company_id: string;
  /** Auth user UUID — may be null for Sellsy-only clients without accounts */
  user_id: string | null;
  company_name: string | null;
  contact_name: string | null;
  email: string | null;
  custom_company_name: string | null;
  client_data_mode: string;
  pricing_tier_id: string | null;
  /** companies.free_delivery: Loberz delivery 100 % paid by Plural (else 50 %). */
  free_delivery: boolean;
};

export type SimpleProduct = {
  id: string;
  name: string;
  custom_name: string | null;
  sku: string | null;
  price_per_kg: number;
  custom_price_per_kg: number | null;
  data_source_mode: string;
  is_active: boolean;
  /** 'service' for the Loberz delivery product — never offered as a line item. */
  kind?: string | null;
  /** Product's sellsy_tax_rate; null → default coffee VAT rate. */
  vat_rate?: number | null;
};

type LineItem = {
  product: SimpleProduct;
  /** kg for bulk lines, number of bags when `bag` is set */
  quantity: number;
  price_per_kg: number;
  bag?: AdminLine["bag"];
};

type BagVariant = { id: string; product_id: string; size_label: string; size_kg: number; price: number };

const lineKey = (i: LineItem) => `${i.product.id}::${i.bag?.sizeLabel ?? "kg"}`;
const toAdminLine = (i: LineItem): AdminLine => ({ productId: i.product.id, quantity: i.quantity, pricePerKg: i.price_per_kg, bag: i.bag });

type ClientTier = TierRulesRow & {
  name: string;
  product_discount_percent: number;
};

// ── Draft-persisted form type ─────────────────────────────────────────────────
// deliveryDateStr is an ISO string (Date doesn't round-trip through JSON).
// lineItems stores full product objects — they serialize cleanly.
type OrderDraftForm = {
  /** company_id of the selected client — always unique */
  selectedCompanyId: string;
  deliveryDateStr: string | null;
  notes: string;
  lineItems: LineItem[];
};

const ORDER_DRAFT_DEFAULT: OrderDraftForm = {
  selectedCompanyId: "",
  deliveryDateStr: null,
  notes: "",
  lineItems: [],
};

/** The client's tier as it is now. Never kept in the draft: a saved draft must not freeze old rates. */
async function fetchCompanyTier(companyId: string): Promise<ClientTier | null> {
  const { data, error } = await supabase
    .from("companies")
    .select("pricing_tiers(name, product_discount_percent, kg_discount_percent, bag_discount_percent, volume_threshold_kg, volume_kg_discount_percent)")
    .eq("id", companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Client introuvable");
  return (data as unknown as { pricing_tiers: ClientTier | null }).pricing_tiers ?? null;
}

const tierKey = (t: ClientTier | null) => t
  ? JSON.stringify([t.name, t.kg_discount_percent, t.bag_discount_percent, t.product_discount_percent, t.volume_threshold_kg, t.volume_kg_discount_percent])
  : "";

interface CreateOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: SimpleClient[];
  products: SimpleProduct[];
  onCreated: () => void;
}

export function CreateOrderDialog({ open, onOpenChange, clients, products, onCreated }: CreateOrderDialogProps) {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [bagVariants, setBagVariants] = useState<BagVariant[]>([]);

  // Sub-kilo Sellsy variants (250 g, 150 g bags) that a line can be switched to
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void supabase
      .from("product_variants")
      .select("id, product_id, size_label, size_kg, price")
      .eq("is_active", true)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) { console.warn("[CreateOrderDialog] variant load failed:", error.message); return; }
        setBagVariants(((data ?? []) as BagVariant[]).filter((v) => isBagVariant(v) && Number(v.price) > 0));
      });
    return () => { cancelled = true; };
  }, [open]);

  const {
    value: form,
    setValue: setForm,
    clearDraft,
    discardDraft,
    flushDraft,
    savedAt: draftSavedAt,
    showBanner: showDraftBanner,
  } = useDraftPersistence<OrderDraftForm>("create-order", ORDER_DRAFT_DEFAULT);

  const { selectedCompanyId, deliveryDateStr, notes, lineItems } = form;
  const [clientTier, setClientTier] = useState<ClientTier | null>(null);
  const [tierStatus, setTierStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  // Always price with the client's current tier, including when a saved draft is restored
  useEffect(() => {
    setClientTier(null);
    if (!open || !selectedCompanyId) { setTierStatus("idle"); return; }
    let cancelled = false;
    setTierStatus("loading");
    fetchCompanyTier(selectedCompanyId)
      .then((tier) => {
        if (cancelled) return;
        setClientTier(tier);
        setTierStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn("[CreateOrderDialog] tier load failed:", err);
        setTierStatus("error");
        toast({ title: "Impossible de charger le palier du client", description: "Le total affiché peut être faux.", variant: "destructive" });
      });
    return () => { cancelled = true; };
  }, [open, selectedCompanyId, toast]);

  // Derived dirty flag: form has meaningful content
  const isDirty = selectedCompanyId !== "" || deliveryDateStr !== null || lineItems.length > 0 || notes !== "";

  // Flush draft immediately on tab hide (before the 500ms debounce fires)
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") flushDraft(); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flushDraft]);

  // Warn before closing/reloading the browser tab with unsaved content
  useBeforeUnload(isDirty);

  // Derived: rehydrate Date from stored ISO string
  const deliveryDate: Date | undefined = deliveryDateStr ? new Date(deliveryDateStr) : undefined;

  // Field setters
  const setDeliveryDate = useCallback((d: Date | undefined) => {
    setForm(p => ({ ...p, deliveryDateStr: d ? d.toISOString() : null }));
  }, [setForm]);

  const setNotes = useCallback((v: string) => setForm(p => ({ ...p, notes: v })), [setForm]);

  const setLineItems = useCallback(
    (updater: LineItem[] | ((prev: LineItem[]) => LineItem[])) => {
      setForm(p => ({
        ...p,
        lineItems: typeof updater === "function" ? updater(p.lineItems) : updater,
      }));
    },
    [setForm],
  );

  // Same breakdown as a client order: tier discount on coffee, Loberz delivery on top
  const activeProducts = useMemo(() => products.filter((p) => p.is_active && p.kind !== "service"), [products]);
  const selectedClient = clients.find((c) => c.company_id === selectedCompanyId);
  const freeDelivery = selectedClient?.free_delivery === true;
  const rules = useMemo(() => tierRulesFromRow(clientTier), [clientTier]);
  const tierSummary = useMemo(() => {
    const d = describeRules(rules);
    return d ? d.charAt(0).toUpperCase() + d.slice(1) : "Aucune remise";
  }, [rules]);
  const breakdown = useMemo(() => computeOrderBreakdown({
    coffeeLines: adminCoffeeLines(lineItems.map((i) => ({
      line: toAdminLine(i),
      vatRate: i.product.vat_rate ?? DEFAULT_COFFEE_VAT_RATE,
    }))),
    rules,
    delivery: { kind: "auto", free: freeDelivery },
  }), [lineItems, rules, freeDelivery]);

  const bagsFor = useCallback(
    (productId: string) => bagVariants.filter((v) => v.product_id === productId),
    [bagVariants],
  );

  /** Sizes a product can be sold in: by the kg, plus each sub-kilo bag. */
  const sizeOptionsFor = useCallback((product: SimpleProduct) => [
    { value: "kg", bag: undefined as AdminLine["bag"] },
    ...bagsFor(product.id).map((v) => ({
      value: v.size_label,
      bag: { sizeLabel: v.size_label, sizeKg: Number(v.size_kg), unitPrice: Number(v.price), variantId: v.id },
    })),
  ], [bagsFor]);

  const addProduct = useCallback((product: SimpleProduct) => {
    const used = new Set(lineItems.filter((i) => i.product.id === product.id).map((i) => i.bag?.sizeLabel ?? "kg"));
    const option = sizeOptionsFor(product).find((o) => !used.has(o.value));
    if (!option) return;
    const price = product.data_source_mode === "custom" && product.custom_price_per_kg != null
      ? product.custom_price_per_kg : product.price_per_kg;
    setLineItems((prev) => [...prev, { product, quantity: option.bag ? 1 : 3, price_per_kg: price, bag: option.bag }]);
  }, [lineItems, setLineItems, sizeOptionsFor]);

  const updateQty = useCallback((key: string, delta: number) => {
    setLineItems((prev) => prev.map((i) =>
      lineKey(i) === key ? { ...i, quantity: Math.max(1, i.quantity + delta) } : i
    ));
  }, [setLineItems]);

  /** Bulk lines edit €/kg; bag lines edit the price per bag. */
  const updatePrice = useCallback((key: string, price: number) => {
    setLineItems((prev) => prev.map((i) => {
      if (lineKey(i) !== key) return i;
      return i.bag ? { ...i, bag: { ...i.bag, unitPrice: price } } : { ...i, price_per_kg: price };
    }));
  }, [setLineItems]);

  const changeSize = useCallback((key: string, value: string) => {
    setLineItems((prev) => {
      const line = prev.find((i) => lineKey(i) === key);
      if (!line) return prev;
      if (prev.some((i) => i.product.id === line.product.id && (i.bag?.sizeLabel ?? "kg") === value)) return prev;
      const option = sizeOptionsFor(line.product).find((o) => o.value === value);
      if (!option) return prev;
      return prev.map((i) => lineKey(i) === key
        ? { ...i, bag: option.bag, quantity: option.bag ? 1 : 3 }
        : i);
    });
  }, [setLineItems, sizeOptionsFor]);

  const removeItem = useCallback((key: string) => {
    setLineItems((prev) => prev.filter((i) => lineKey(i) !== key));
  }, [setLineItems]);

  const resetForm = useCallback(() => { discardDraft(); }, [discardDraft]);

  const handleClientChange = useCallback((companyId: string) => {
    setForm(p => ({ ...p, selectedCompanyId: companyId }));
  }, [setForm]);

  const handleSave = useCallback(async () => {
    if (!selectedCompanyId) { toast({ title: "Choisissez un client", variant: "destructive" }); return; }
    if (!deliveryDate) { toast({ title: "Choisissez une date de livraison", variant: "destructive" }); return; }
    if (lineItems.length === 0) { toast({ title: "Ajoutez au moins un produit", variant: "destructive" }); return; }

    // Resolve the auth user_id for the selected company (may be null for Sellsy-only clients)
    const orderUserId = selectedClient?.user_id ?? null;
    const deliveryRow = deliveryRowFor(breakdown);

    setSaving(true);
    try {
      // The total on screen must be the one saved: stop if the tier moved since it was loaded
      const currentTier = await fetchCompanyTier(selectedCompanyId);
      if (tierKey(currentTier) !== tierKey(clientTier)) {
        setClientTier(currentTier);
        setTierStatus("ready");
        toast({ title: "Le palier du client a changé", description: "Vérifiez le nouveau total, puis validez à nouveau.", variant: "destructive" });
        return;
      }

      // Look up the Loberz product before creating anything, so a missing product leaves no orphan order
      let loberzId: string | null = null;
      if (deliveryRow) {
        const { data: loberz, error: loberzErr } = await supabase
          .from("products").select("id").eq("sku", LOBERZ_SKU).limit(1).maybeSingle();
        if (loberzErr) throw loberzErr;
        if (!loberz) throw new Error(`Produit de livraison (sku ${LOBERZ_SKU}) introuvable`);
        loberzId = loberz.id;
      }

      // orders.delivery_discount_percent is no longer written (DB default 0): delivery lives in the Loberz row
      // The snapshot is write-once, so it goes in the same insert as the order (id generated here)
      const orderId = crypto.randomUUID();
      const deliveryYmd = format(deliveryDate, "yyyy-MM-dd");
      // The order is frozen with the rule set and the kg rate it was placed at
      const discountPercent = breakdown.coffee.discountPercent;
      const clientSnapshot = buildClientSnapshot({
        items: adminLinesToSnapshotItems(lineItems.map((i) => ({ name: productRowName(i.product), line: toAdminLine(i) }))),
        breakdown,
        deliveryDate: deliveryYmd,
        notes: notes.trim() || null,
        discountPercent,
        source: "admin",
        orderId,
      });
      const { data: order, error: orderErr } = await supabase.from("orders").insert({
        id: orderId,
        client_snapshot: clientSnapshot,
        user_id: orderUserId,
        company_id: selectedCompanyId,
        delivery_date: deliveryYmd,
        total_kg: breakdown.coffee.kg,
        total_price: breakdown.totalHT,
        status: "received",
        invoicing_status: "not_sent",
        discount_percent: discountPercent,
        pricing_rules: rules,
        pricing_tier_name: clientTier?.name ?? null,
      } as any).select("id").single();

      if (orderErr || !order) throw orderErr || new Error("Impossible de créer la commande");

      const baseItems = lineItems.map((i) => {
        const line = toAdminLine(i);
        return {
          order_id: order.id,
          product_id: i.product.id,
          product_name: productRowName(i.product),
          product_sku: i.product.sku,
          quantity: lineQuantityKg(line),
          price_per_kg: linePricePerKg(line),
          size_label: i.bag?.sizeLabel ?? null,
          size_kg: i.bag?.sizeKg ?? null,
          product_variant_id: i.bag?.variantId ?? null,
        };
      });
      const items = adminOrderItemRows(breakdown.coffee.lineRates, baseItems);

      const deliveryItem = deliveryRow && loberzId
        ? [{
            order_id: order.id,
            product_id: loberzId,
            product_name: LOBERZ_PRODUCT_NAME,
            product_sku: LOBERZ_SKU,
            quantity: 1,
            kind: "service",
            ...deliveryRow,
          }]
        : [];

      const { error: itemsErr } = await supabase.from("order_items").insert(withOrderItemDefaults([...items, ...deliveryItem]));
      if (itemsErr) {
        await supabase.from("orders").delete().eq("id", order.id);
        throw itemsErr;
      }

      // Log status history
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from("order_status_history").insert({
          order_id: order.id,
          status: "received",
          changed_by: user.id,
        });
      }

      toast({ title: "Commande créée" });
      clearDraft();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ title: "Impossible de créer la commande", description: err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }, [selectedCompanyId, selectedClient, deliveryDate, lineItems, breakdown, rules, clientTier, notes, toast, clearDraft, onOpenChange, onCreated]);

  const getClientLabel = (c: SimpleClient) => {
    const name = c.client_data_mode === "custom" && c.custom_company_name
      ? c.custom_company_name : c.company_name;
    return name || c.email || c.company_id.slice(0, 8);
  };

  const getProductLabel = (p: SimpleProduct) =>
    p.data_source_mode === "custom" && p.custom_name ? p.custom_name : p.name;

  // A product stays offered while it has a size not yet on the order (kg or a bag)
  const availableProducts = activeProducts.filter((p) =>
    lineItems.filter((i) => i.product.id === p.id).length < sizeOptionsFor(p).length);

  return (
    // Keep draft alive on close — only discard on explicit Cancel or successful save
    <Dialog open={open} onOpenChange={(v) => { if (!v) onOpenChange(false); else onOpenChange(true); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto w-[calc(100vw-2rem)] mx-auto">
        <DialogHeader>
          <DialogTitle>Nouvelle commande</DialogTitle>
          <DialogDescription>Créer une commande pour le compte d'un client.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {showDraftBanner && draftSavedAt && (
            <DraftBanner savedAt={draftSavedAt} onDiscard={resetForm} />
          )}

          {/* Client */}
          <div>
            <label className="text-sm font-medium text-foreground mb-1.5 block">Client</label>
            <Select value={selectedCompanyId} onValueChange={handleClientChange} disabled={saving}>
              <SelectTrigger><SelectValue placeholder="Choisir un client…" /></SelectTrigger>
              <SelectContent>
                {clients.map((c) => (
                  <SelectItem key={c.company_id} value={c.company_id}>{getClientLabel(c)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {clientTier && (
              <div className="mt-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground flex items-center gap-2">
                <span className="font-medium text-foreground">{clientTier.name}</span>
                <span>{tierSummary}</span>
              </div>
            )}
            {tierStatus === "error" && (
              <p role="alert" className="mt-1.5 text-xs text-destructive">Palier non chargé : le total affiché peut être faux.</p>
            )}
          </div>

          {/* Delivery date */}
          <div>
            <label className="text-sm font-medium text-foreground mb-1.5 block">Date de livraison</label>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className={cn("w-full justify-start text-left font-normal", !deliveryDate && "text-muted-foreground")}>
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {deliveryDate ? format(deliveryDate, "PPP", { locale: fr }) : "Choisir une date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar locale={fr}
                  mode="single"
                  selected={deliveryDate}
                  onSelect={setDeliveryDate}
                  initialFocus
                  className={cn("p-3 pointer-events-auto")}
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Line items */}
          <div>
            <label className="text-sm font-medium text-foreground mb-1.5 block">Produits</label>
            {lineItems.length > 0 && (
              <div className="space-y-2 mb-3">
                {lineItems.map((item) => {
                  const key = lineKey(item);
                  const sizeOptions = sizeOptionsFor(item.product);
                  return (
                  <div key={key} className="rounded-lg border border-border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground text-sm truncate flex-1">{getProductLabel(item.product)}</span>
                      <button
                        className="w-7 h-7 rounded flex-shrink-0 flex items-center justify-center text-destructive hover:bg-destructive/10 transition-colors"
                        onClick={() => removeItem(key)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {sizeOptions.length > 1 && (
                      <Select value={item.bag?.sizeLabel ?? "kg"} onValueChange={(v) => changeSize(key, v)}>
                        <SelectTrigger className="h-8 w-full text-sm"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {sizeOptions.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.bag ? `Sachet ${o.bag.sizeLabel} — €${o.bag.unitPrice.toFixed(2)}` : "Au kg (vrac)"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-muted-foreground mr-1">Qté</span>
                        <button
                          className="w-6 h-6 rounded flex items-center justify-center border border-border text-muted-foreground hover:bg-muted transition-colors"
                          onClick={() => updateQty(key, -1)}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <Input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => {
                            const val = parseInt(e.target.value);
                            if (!isNaN(val) && val > 0) {
                              setLineItems((prev) => prev.map((i) =>
                                lineKey(i) === key ? { ...i, quantity: val } : i
                              ));
                            }
                          }}
                          className="w-12 h-6 text-center text-sm tabular-nums px-1"
                        />
                        <button
                          className="w-6 h-6 rounded flex items-center justify-center border border-border text-muted-foreground hover:bg-muted transition-colors"
                          onClick={() => updateQty(key, 1)}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <span className="text-xs text-muted-foreground">{item.bag ? `sachet${item.quantity > 1 ? "s" : ""}` : "kg"}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-muted-foreground">{item.bag ? "€/sachet" : "€/kg"}</span>
                        <Input
                          type="number"
                          step="0.01"
                          min={0}
                          value={item.bag ? item.bag.unitPrice : item.price_per_kg}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (!isNaN(val)) updatePrice(key, val);
                          }}
                          className="w-16 h-6 text-right text-sm tabular-nums px-1"
                        />
                      </div>
                      <span className="ml-auto text-sm font-medium tabular-nums text-foreground">
                        €{lineGrossHT(toAdminLine(item)).toFixed(2)}
                      </span>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {/* Add product dropdown */}
            {availableProducts.length > 0 && (
              // Remounted after each pick (key = number of lines): the box shows its placeholder
              // again, so the same coffee can be picked twice (bulk, then its 250 g bag), and
              // keyboard type-ahead can't keep adding lines from the same box.
              <Select key={lineItems.length} onValueChange={(id) => {
                const p = activeProducts.find((pr) => pr.id === id);
                if (p) addProduct(p);
              }}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="+ Ajouter un produit…" />
                </SelectTrigger>
                <SelectContent>
                  {availableProducts.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <span className="flex items-center justify-between gap-4 w-full">
                        <span>{getProductLabel(p)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          €{(p.data_source_mode === "custom" && p.custom_price_per_kg != null ? p.custom_price_per_kg : p.price_per_kg).toFixed(2)}/kg
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="text-sm font-medium text-foreground mb-1.5 block">Notes (facultatif)</label>
            <Textarea
              placeholder="Instructions particulières…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>

          {/* Totals — what is stored: total_price = total HT incl. delivery */}
          {lineItems.length > 0 && <PriceBreakdown breakdown={breakdown} />}

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => { resetForm(); onOpenChange(false); }} disabled={saving}>
              Annuler
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving || tierStatus === "loading"} className="gap-2">
              {saving ? "Creating…" : (
                <>
                  <Plus className="w-4 h-4" /> Create Order
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
