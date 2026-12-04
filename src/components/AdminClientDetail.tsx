import { useState, useEffect } from "react";
import { Link2, Unlink2, AlertTriangle, Loader2, Clock, RefreshCw, ChevronDown, ChevronRight, Package } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import { useDraftPersistence } from "@/hooks/useDraftPersistence";
import { DraftBanner } from "@/components/DraftBanner";
import { orderInvoiceId } from "@/lib/sellsyInvoiceId";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { describeRules, tierRulesFromRow } from "@/lib/tierRules";
import { format, parseISO } from "date-fns";
import { ORDER_STATUS_LABEL, normalizeOrderStatus } from "@/lib/orderStatuses";
import { fr } from "date-fns/locale";
import { MandateBadge } from "@/components/MandateBadge";
import { formatCheckedAgo } from "@/lib/mandateAdmin";
import { checkMandateNow, setMandateExempt } from "@/services/mandate";
import type { MandateState } from "../../supabase/functions/_shared/mandate-state";

export type AppClient = {
  id: string;
  user_id: string;
  company_name: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  delivery_address: string | null;
  pricing_tier: string | null;
  pricing_tier_id: string | null;
  /** companies.free_delivery: Plural pays 100 % of the Loberz delivery instead of 50 %. */
  free_delivery: boolean;
  sellsy_client_id: string | null;
  onboarding_status: string | null;
  client_data_mode: "sellsy" | "custom";
  custom_company_name: string | null;
  custom_contact_name: string | null;
  custom_email: string | null;
  custom_phone: string | null;
  custom_delivery_address: string | null;
  custom_pricing_tier: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
  /** From company_mandates (admin SELECT) and companies.mandate_exempt. */
  mandate_state?: MandateState | null;
  mandate_reason?: "unlinked" | "unchecked" | null;
  mandate_exempt?: boolean;
  mandate_checked_at?: string | null;
  mandate_sellsy_status?: string | null;
  mandate_last_error?: string | null;
};

type PricingTierOption = {
  id: string;
  name: string;
  product_discount_percent: number;
  kg_discount_percent?: number | null;
  bag_discount_percent?: number | null;
  volume_threshold_kg?: number | null;
  volume_kg_discount_percent?: number | null;
};

function tierSummaryText(t: PricingTierOption): string {
  const text = describeRules(tierRulesFromRow(t));
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Aucune remise";
}

type ClientOrderItem = {
  id: string;
  product_name: string;
  product_sku: string | null;
  quantity: number;
  price_per_kg: number;
  size_label: string | null;
};

type ClientOrder = {
  id: string;
  created_at: string;
  delivery_date: string | null;
  status: string;
  total_kg: number;
  total_price: number;
  sellsy_id: string | null;
  sellsy_invoice_id: string | null;
  items: ClientOrderItem[];
};

interface Props {
  client: AppClient | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

// ── Draft-persisted form data ─────────────────────────────────────────────────
type ClientEditFormData = {
  dataMode: "sellsy" | "custom";
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  deliveryAddress: string;
  pricingTier: string;
  pricingTierId: string | null;
  freeDelivery: boolean;
};

function clientToFormData(client: AppClient): ClientEditFormData {
  return {
    dataMode: client.client_data_mode ?? "custom",
    companyName: client.custom_company_name ?? client.company_name ?? "",
    contactName: client.custom_contact_name ?? client.contact_name ?? "",
    email: client.custom_email ?? client.email ?? "",
    phone: client.custom_phone ?? client.phone ?? "",
    deliveryAddress: client.custom_delivery_address ?? client.delivery_address ?? "",
    pricingTier: client.custom_pricing_tier ?? client.pricing_tier ?? "standard",
    pricingTierId: client.pricing_tier_id ?? null,
    freeDelivery: client.free_delivery === true,
  };
}

export function AdminClientDetail({ client, open, onOpenChange, onSaved }: Props) {
  const { toast } = useToast();

  // Transient UI state — not persisted
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pendingModeSwitch, setPendingModeSwitch] = useState<"sellsy" | "custom" | null>(null);
  const [tierOptions, setTierOptions] = useState<PricingTierOption[]>([]);
  const [pendingTierChange, setPendingTierChange] = useState<string | null>(null);
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [sellsyClientId, setSellsyClientId] = useState<string>(client?.sellsy_client_id ?? "");

  // ── Draft-persisted form state (key includes client id for per-client drafts) ──
  const defaultFormData = client ? clientToFormData(client) : {
    dataMode: "custom" as const, companyName: "", contactName: "", email: "",
    phone: "", deliveryAddress: "", pricingTier: "standard", pricingTierId: null, freeDelivery: false,
  };

  const {
    value: form,
    setValue: setForm,
    clearDraft,
    discardDraft,
    savedAt: draftSavedAt,
    showBanner: showDraftBanner,
  } = useDraftPersistence<ClientEditFormData>(
    `admin-client-edit:${client?.id ?? "none"}`,
    defaultFormData,
  );

  const { dataMode, companyName, contactName, email, phone, deliveryAddress, pricingTier, pricingTierId } = form;
  // Drafts saved before the flag existed have no freeDelivery: fall back to the stored value
  const freeDelivery = form.freeDelivery ?? client?.free_delivery === true;

  // Field-specific setters
  const setDataMode = (v: "sellsy" | "custom") => setForm(p => ({ ...p, dataMode: v }));
  const setCompanyName = (v: string) => setForm(p => ({ ...p, companyName: v }));
  const setContactName = (v: string) => setForm(p => ({ ...p, contactName: v }));
  const setEmail = (v: string) => setForm(p => ({ ...p, email: v }));
  const setPhone = (v: string) => setForm(p => ({ ...p, phone: v }));
  const setDeliveryAddress = (v: string) => setForm(p => ({ ...p, deliveryAddress: v }));
  const setPricingTier = (v: string) => setForm(p => ({ ...p, pricingTier: v }));
  const setPricingTierId = (v: string | null) => setForm(p => ({ ...p, pricingTierId: v }));
  const setFreeDelivery = (v: boolean) => setForm(p => ({ ...p, freeDelivery: v }));

  useEffect(() => {
    if (!open) return;
    setSellsyClientId(client?.sellsy_client_id ?? "");
    supabase.from("pricing_tiers").select("id, name, product_discount_percent, kg_discount_percent, bag_discount_percent, volume_threshold_kg, volume_kg_discount_percent").eq("is_active", true).order("name")
      .then(({ data }) => setTierOptions((data ?? []) as PricingTierOption[]));
  }, [open, client?.id]);

  useEffect(() => {
    if (!open || !client) return;
    setLoadingOrders(true);
    setExpandedOrderId(null);

    // Fetch orders by company_id AND by user_id (older orders placed before company linking).
    // Step 1: get all user_ids linked to this company via contacts.
    supabase
      .from("contacts")
      .select("user_id")
      .eq("company_id", client.id)
      .not("user_id", "is", null)
      .then(async ({ data: contactRows }) => {
        const userIds = (contactRows ?? []).map((c: any) => c.user_id as string).filter(Boolean);

        // Step 2: build OR filter: company_id match OR user_id match
        let query = supabase
          .from("orders")
          .select("id, created_at, delivery_date, status, total_kg, total_price, sellsy_id, sellsy_invoice_id, order_items(id, product_name, product_sku, quantity, price_per_kg, size_label, kind)");

        if (userIds.length > 0) {
          query = query.or(`company_id.eq.${client.id},user_id.in.(${userIds.join(",")})`);
        } else {
          query = query.eq("company_id", client.id);
        }

        const { data } = await query.order("created_at", { ascending: false });

        // Deduplicate by id in case a row matched both conditions
        const seen = new Set<string>();
        const unique = (data ?? []).filter((o: any) => {
          if (seen.has(o.id)) return false;
          seen.add(o.id);
          return true;
        });

        setOrders(
          unique.map((o: any) => ({
            id: o.id,
            created_at: o.created_at,
            delivery_date: o.delivery_date ?? null,
            status: o.status ?? "pending",
            total_kg: Number(o.total_kg),
            total_price: Number(o.total_price),
            sellsy_id: o.sellsy_id ?? null,
            sellsy_invoice_id: o.sellsy_invoice_id ?? null,
            // The Loberz service row is counted in total_price (HT incl. delivery), not listed as coffee
            items: (o.order_items ?? []).filter((i: any) => i.kind !== "service").map((i: any) => ({
              id: i.id,
              product_name: i.product_name,
              product_sku: i.product_sku ?? null,
              quantity: Number(i.quantity),
              price_per_kg: Number(i.price_per_kg),
              size_label: i.size_label ?? null,
            })),
          }))
        );
        setLoadingOrders(false);
      });
  }, [open, client?.id]);

  // ── SEPA mandate (admin) ──
  type MandateView = {
    state: MandateState | null;
    reason: "unlinked" | "unchecked" | null;
    exempt: boolean;
    checkedAt: string | null;
    sellsyStatus: string | null;
  };
  const mandateFromClient = (c: AppClient | null): MandateView => ({
    state: c?.mandate_state ?? null,
    reason: c?.mandate_reason ?? null,
    exempt: c?.mandate_exempt === true,
    checkedAt: c?.mandate_checked_at ?? null,
    sellsyStatus: c?.mandate_sellsy_status ?? null,
  });
  const [mandate, setMandate] = useState<MandateView>(() => mandateFromClient(client));
  const [checkingMandate, setCheckingMandate] = useState(false);
  const [lastSyncFailed, setLastSyncFailed] = useState(false);

  useEffect(() => {
    setMandate(mandateFromClient(client));
  }, [client?.id, client?.mandate_state, client?.mandate_exempt, client?.mandate_checked_at]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    supabase
      .from("mandate_sync_runs")
      .select("ok")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setLastSyncFailed(data?.ok === false);
      });
    return () => { cancelled = true; };
  }, [open]);

  const handleCheckMandate = async () => {
    if (!client) return;
    setCheckingMandate(true);
    try {
      const row = await checkMandateNow(client.id);
      if (row && typeof row === "object" && "state" in row) {
        setMandate((m) => ({
          ...m,
          state: row.state ?? m.state,
          reason: row.reason ?? null,
          checkedAt: row.checked_at ?? new Date().toISOString(),
          sellsyStatus: row.sellsy_status ?? null,
        }));
      } else {
        const { data } = await supabase
          .from("company_mandates")
          .select("state, reason, checked_at, sellsy_status")
          .eq("company_id", client.id)
          .maybeSingle();
        if (data) {
          setMandate((m) => ({
            ...m,
            state: data.state as MandateState,
            reason: (data.reason ?? null) as MandateView["reason"],
            checkedAt: data.checked_at ?? null,
            sellsyStatus: data.sellsy_status ?? null,
          }));
        }
      }
      onSaved();
    } catch (err) {
      toast({ title: "Vérification impossible", description: String(err), variant: "destructive" });
    } finally {
      setCheckingMandate(false);
    }
  };

  const handleToggleExempt = async (next: boolean) => {
    if (!client) return;
    const previous = mandate.exempt;
    setMandate((m) => ({ ...m, exempt: next }));
    try {
      await setMandateExempt(client.id, next);
      onSaved();
    } catch (err) {
      setMandate((m) => ({ ...m, exempt: previous }));
      toast({ title: "Échec de la mise à jour", description: String(err), variant: "destructive" });
    }
  };

  const isSellsyMode = dataMode === "sellsy";

  const handleModeSwitch = (newMode: "sellsy" | "custom") => {
    if (newMode === dataMode) return;
    setPendingModeSwitch(newMode);
  };

  const confirmModeSwitch = () => {
    if (!pendingModeSwitch || !client) return;
    if (pendingModeSwitch === "custom") {
      setForm(p => ({
        ...p,
        dataMode: "custom",
        companyName: client.company_name ?? "",
        contactName: client.contact_name ?? "",
        email: client.email ?? "",
        phone: client.phone ?? "",
        deliveryAddress: client.delivery_address ?? "",
        pricingTier: client.pricing_tier ?? "standard",
      }));
    }
    if (pendingModeSwitch === "sellsy") {
      setForm(p => ({
        ...p,
        dataMode: "sellsy",
        companyName: "", contactName: "", email: "",
        phone: "", deliveryAddress: "", pricingTier: "",
      }));
    }
    setPendingModeSwitch(null);
  };

  const handleSave = async () => {
    if (!client) return;
    setSaving(true);
    try {
      // Update company core fields
      const { error: companyErr } = await supabase
        .from("companies")
        .update({
          client_data_mode: dataMode,
          name: dataMode === "custom" ? (companyName || client.company_name) : client.company_name,
          email: email || null,
          phone: phone || null,
          pricing_tier_id: pricingTierId,
          free_delivery: freeDelivery,
          sellsy_client_id: sellsyClientId.trim() || null,
        })
        .eq("id", client.id);
      if (companyErr) throw companyErr;

      // Update primary contact name / email / phone
      if (dataMode === "custom") {
        await supabase
          .from("contacts")
          .update({
            last_name: contactName || null,
            email: email || null,
            phone: phone || null,
          })
          .eq("company_id", client.id)
          .eq("is_primary", true);
      }

      // Upsert delivery address
      if (deliveryAddress) {
        const { data: existingAddr } = await supabase
          .from("company_addresses")
          .select("id")
          .eq("company_id", client.id)
          .eq("label", "Delivery")
          .maybeSingle();

        if (existingAddr) {
          await supabase.from("company_addresses")
            .update({ address_line1: deliveryAddress })
            .eq("id", existingAddr.id);
        } else {
          await supabase.from("company_addresses").insert({
            company_id: client.id,
            label: "Delivery",
            address_line1: deliveryAddress,
          });
        }
      }

      clearDraft();
      toast({ title: "Client mis à jour" });
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Échec de l'enregistrement", description: String(err), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (!client) return null;

  const resolvedCompany = isSellsyMode ? (client.company_name ?? "—") : (companyName || (client.company_name ?? "—"));
  const resolvedContact = isSellsyMode ? (client.contact_name ?? "—") : (contactName || (client.contact_name ?? "—"));

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="text-left">
            <DialogTitle className="flex flex-wrap items-center gap-2 pr-10 sm:pr-8 leading-snug">
              <span className="min-w-0 break-words">{resolvedCompany}</span>
              <Badge
                variant={client.onboarding_status === "completed" ? "default" : "secondary"}
                className="text-[10px]"
              >
                {client.onboarding_status === "completed" ? "Actif" : "En attente"}
              </Badge>
            </DialogTitle>
            <DialogDescription>Gérer la fiche client et la source des données.</DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {showDraftBanner && draftSavedAt && (
              <DraftBanner savedAt={draftSavedAt} onDiscard={discardDraft} />
            )}

            {/* 1. Order History */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-foreground">Historique des commandes</p>
                {loadingOrders && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              </div>
              {!loadingOrders && orders.length === 0 && (
                <div className="flex items-center gap-2 rounded-lg bg-muted/30 border border-dashed border-border px-3 py-4 text-xs text-muted-foreground">
                  <Package className="h-4 w-4 shrink-0" />
                  Aucune commande pour ce client.
                </div>
              )}
              {orders.length > 0 && (
                <div className="space-y-1.5">
                  {orders.map((order) => {
                    const isExpanded = expandedOrderId === order.id;
                    const orderRef = `#${order.id.slice(0, 8).toUpperCase()}`;
                    const statusColor =
                      order.status === "confirmed" ? "bg-brand-blue-100 text-brand-blue-700 border-brand-blue" :
                      order.status === "received" ? "bg-brand-green-100 text-brand-green-600 border-brand-green/40" :
                      order.status === "cancelled" ? "bg-brand-coral-100 text-brand-red-700 border-brand-coral" :
                      "bg-muted text-muted-foreground border-border";
                    return (
                      <div key={order.id} className="rounded-lg border border-border overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                          className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-muted/40 transition-colors"
                        >
                          {isExpanded
                            ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                          <span className="text-xs font-mono font-semibold text-foreground">{orderRef}</span>
                          <span className={cn("ml-auto sm:ml-0 sm:order-last rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize", statusColor)}>
                            {ORDER_STATUS_LABEL[normalizeOrderStatus(order.status)]}
                          </span>
                          <span data-row-break className="basis-full h-0 sm:hidden" aria-hidden="true" />
                          <span className="flex-1 whitespace-nowrap pl-6 sm:pl-0 text-xs text-muted-foreground tabular-nums">
                            {format(parseISO(order.created_at), "d MMM yyyy", { locale: fr })}
                            {order.delivery_date && (
                              <span className="ml-1.5">→ {format(parseISO(order.delivery_date), "d MMM", { locale: fr })}</span>
                            )}
                          </span>
                          <span className="ml-auto flex items-baseline gap-3 whitespace-nowrap">
                            <span className="text-xs font-medium tabular-nums text-muted-foreground">
                              {order.total_kg} kg
                            </span>
                            <span className="text-xs font-semibold tabular-nums text-foreground">
                              €{order.total_price.toFixed(2)} HT
                            </span>
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="border-t border-border bg-muted/20 px-3 py-2 space-y-1">
                            {order.items.map((item) => (
                              <div key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                                <span className="min-w-0 text-foreground font-medium break-words">{item.product_name}</span>
                                <span className="shrink-0 text-muted-foreground tabular-nums">
                                  {item.quantity} kg{item.size_label ? ` · ${item.size_label}` : ""}
                                  {" · "}€{item.price_per_kg.toFixed(2)}/kg
                                </span>
                              </div>
                            ))}
                            {orderInvoiceId(order) && (
                              <p className="text-[10px] text-muted-foreground/60 pt-1">Sellsy #{orderInvoiceId(order)}</p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 2. Client company information */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Nom de l'entreprise</p>
                {isSellsyMode ? (
                  <div className="rounded-lg bg-muted/40 p-3">
                    <p className="text-sm font-medium text-foreground">{client.company_name ?? "—"}</p>
                  </div>
                ) : (
                  <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Nom de l'entreprise" />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Nom du contact</p>
                {isSellsyMode ? (
                  <div className="rounded-lg bg-muted/40 p-3">
                    <p className="text-sm text-foreground">{client.contact_name ?? "—"}</p>
                  </div>
                ) : (
                  <Input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Nom du contact" />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">E-mail</p>
                {isSellsyMode ? (
                  <div className="rounded-lg bg-muted/40 p-3">
                    <p className="text-sm text-foreground">{client.email ?? "—"}</p>
                  </div>
                ) : (
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email@company.com" />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Téléphone</p>
                {isSellsyMode ? (
                  <div className="rounded-lg bg-muted/40 p-3">
                    <p className="text-sm text-foreground">{client.phone ?? "—"}</p>
                  </div>
                ) : (
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+33 6 12 34 56 78" />
                )}
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <p className="text-xs text-muted-foreground">Adresse de livraison</p>
                {isSellsyMode ? (
                  <div className="rounded-lg bg-muted/40 p-3">
                    <p className="text-sm text-foreground">{client.delivery_address ?? "—"}</p>
                  </div>
                ) : (
                  <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="Adresse de livraison complète" />
                )}
              </div>
            </div>

            {/* 4. Pricing Tier */}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Palier tarifaire</p>
              {tierOptions.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => { setPricingTierId(null); setPricingTier("standard"); }}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                        !pricingTierId
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                      )}
                    >
                      Aucun palier (standard)
                    </button>
                    {tierOptions.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          if (pricingTierId && pricingTierId !== t.id) {
                            setPendingTierChange(t.id);
                          } else {
                            setPricingTierId(t.id);
                            setPricingTier(t.name);
                          }
                        }}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                          pricingTierId === t.id
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border text-muted-foreground hover:border-foreground hover:text-foreground"
                        )}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                  {pricingTierId && (() => {
                    const sel = tierOptions.find((t) => t.id === pricingTierId);
                    if (!sel) return null;
                    return (
                      <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                        {tierSummaryText(sel)}
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Aucun palier tarifaire. Créez-en dans la section Tarifs.</p>
              )}
            </div>

            {/* SEPA direct-debit mandate (Sellsy) */}
            <div className="space-y-2 rounded-lg border border-border px-3 py-2.5" aria-label="Mandat SEPA">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-foreground">Mandat de prélèvement SEPA</p>
                <div className="flex items-center gap-2">
                  {mandate.exempt ? (
                    <span className="text-xs text-muted-foreground">Dispensé</span>
                  ) : mandate.state === "signed" ? (
                    <span className="text-xs font-medium text-brand-green-600">Mandat signé</span>
                  ) : (
                    <MandateBadge state={mandate.state} reason={mandate.reason} exempt={mandate.exempt} />
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {mandate.sellsyStatus ? <span className="font-mono">{mandate.sellsyStatus}</span> : null}
                {mandate.sellsyStatus ? " · " : null}
                {formatCheckedAgo(mandate.checkedAt, new Date())}
              </p>
              {lastSyncFailed && (
                <p className="text-xs text-destructive">Dernière vérification échouée</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button type="button" variant="outline" size="sm" disabled={checkingMandate} onClick={() => void handleCheckMandate()}>
                  {checkingMandate ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                  Vérifier maintenant
                </Button>
                <div className="flex items-center gap-2">
                  <label htmlFor="mandate-exempt" className="text-sm text-foreground cursor-pointer">Dispensé de mandat</label>
                  <Switch id="mandate-exempt" checked={mandate.exempt} onCheckedChange={(v) => void handleToggleExempt(v)} />
                </div>
              </div>
            </div>

            {/* Free delivery — app-only setting, editable in both data modes */}
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
              <div className="space-y-0.5">
                <label htmlFor="free-delivery" className="text-sm font-medium text-foreground cursor-pointer">Livraison gratuite</label>
                <p className="text-xs text-muted-foreground">
                  {freeDelivery ? "Plural prend en charge 100 % de la livraison Loberz." : "Plural prend en charge 50 % de la livraison Loberz."}
                </p>
              </div>
              <Switch id="free-delivery" checked={freeDelivery} onCheckedChange={setFreeDelivery} />
            </div>

            {/* 5. Client Data Source */}
            <div className="rounded-xl border-2 border-border p-4 space-y-3">
              <p className="text-sm font-medium text-foreground">Source des données client</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleModeSwitch("sellsy")}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border-2 p-3 text-left transition-all",
                    isSellsyMode
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-muted-foreground/50"
                  )}
                >
                  <Link2 className={cn("h-4 w-4 shrink-0", isSellsyMode ? "text-primary" : "text-muted-foreground")} />
                  <div>
                    <p className={cn("text-sm font-medium", isSellsyMode ? "text-primary font-semibold" : "text-foreground")}>Synchronisé avec Sellsy</p>
                    <p className="text-[11px] text-muted-foreground">Lecture seule</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch("custom")}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border-2 p-3 text-left transition-all",
                    !isSellsyMode
                      ? "border-accent-foreground bg-accent/50"
                      : "border-border hover:border-muted-foreground/50"
                  )}
                >
                  <Unlink2 className={cn("h-4 w-4 shrink-0", !isSellsyMode ? "text-accent-foreground" : "text-muted-foreground")} />
                  <div>
                    <p className={cn("text-sm font-medium", !isSellsyMode ? "text-accent-foreground" : "text-foreground")}>Personnalisé dans l'app</p>
                    <p className="text-[11px] text-muted-foreground">Modifiable dans l'app</p>
                  </div>
                </button>
              </div>

              {isSellsyMode ? (
                <div className="flex items-center gap-2 rounded-lg bg-primary/5 border border-primary/20 px-3 py-2">
                  <Link2 className="h-3.5 w-3.5 text-primary" />
                  <p className="text-xs text-primary font-medium">Synchronisé avec Sellsy — contact et livraison en lecture seule</p>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg bg-accent/30 border border-accent px-3 py-2">
                  <AlertTriangle className="h-3.5 w-3.5 text-accent-foreground" />
                  <p className="text-xs text-accent-foreground font-medium">Personnalisé — les modifications ne s'appliquent que dans l'app</p>
                </div>
              )}

              {client.sellsy_client_id && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    {client.last_synced_at
                      ? `Dernière synchro : ${format(parseISO(client.last_synced_at), "d MMM yyyy HH:mm", { locale: fr })}`
                      : "Jamais synchronisé avec Sellsy"}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={syncing}
                    className="gap-1.5 text-xs h-7"
                    onClick={async () => {
                      setSyncing(true);
                      try {
                        const { data, error } = await supabase.functions.invoke("sellsy-sync", {
                          body: { mode: "sync-client", sellsy_client_id: client.sellsy_client_id, client_id: client.id },
                        });
                        if (error) throw error;
                        if (!data?.success) throw new Error(data?.error ?? "Échec de la synchronisation");
                        toast({ title: "Client synchronisé depuis Sellsy" });
                        onSaved();
                      } catch (err) {
                        toast({ title: "Échec de la synchronisation", description: String(err), variant: "destructive" });
                      } finally {
                        setSyncing(false);
                      }
                    }}
                  >
                    {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    Synchroniser depuis Sellsy
                  </Button>
                </div>
              )}
            </div>

            {/* 5. Sellsy Client ID */}
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">ID client Sellsy (pour la facturation)</p>
              <Input
                value={sellsyClientId}
                onChange={(e) => setSellsyClientId(e.target.value)}
                placeholder="e.g. 123456"
                className="font-mono text-sm"
              />
              {!sellsyClientId.trim() && (
                <p className="text-[11px] text-warning flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  Sans ID Sellsy, impossible d'envoyer des factures à ce client.
                </p>
              )}
            </div>

            {/* Onboarding info */}
            <div className="rounded-lg bg-muted/30 border border-dashed border-border px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                Inscrit le {format(parseISO(client.created_at), "d MMM yyyy", { locale: fr })} · Statut : <span className="font-medium">{client.onboarding_status === "completed" ? "inscription terminée" : "inscription en attente"}</span>
              </p>
            </div>

            {/* Save */}
            <div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end gap-2 border-t border-border bg-background/95 px-6 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
              <Button onClick={handleSave} disabled={saving} className="gap-2">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Enregistrer
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Mode switch confirmation */}
      <AlertDialog open={!!pendingModeSwitch} onOpenChange={(open) => !open && setPendingModeSwitch(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {pendingModeSwitch === "custom" ? "Passer en mode personnalisé ?" : "Revenir à la synchro Sellsy ?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingModeSwitch === "custom"
                ? "Les données Sellsy seront remplacées dans l'app uniquement. Les données de facturation Sellsy ne changent pas."
                : "Les modifications faites dans l'app (contact, adresse, tarifs) seront perdues et remplacées par les données Sellsy."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={confirmModeSwitch}>
              {pendingModeSwitch === "custom" ? "Passer en personnalisé" : "Revenir à Sellsy"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Tier change warning */}
      <AlertDialog open={!!pendingTierChange} onOpenChange={(v) => !v && setPendingTierChange(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Changer le palier tarifaire ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Cela s'applique à toutes les prochaines commandes de ce client. Les commandes existantes ne sont pas recalculées.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (pendingTierChange) {
                const tier = tierOptions.find((t) => t.id === pendingTierChange);
                setForm(p => ({
                  ...p,
                  pricingTierId: pendingTierChange,
                  pricingTier: tier?.name ?? p.pricingTier,
                }));
              }
              setPendingTierChange(null);
            }}>
              Changer le palier
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
