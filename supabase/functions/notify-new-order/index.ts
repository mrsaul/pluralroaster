// ── PluralRoaster — New Order Notification ───────────────────────────────────
// Triggered by a Supabase Database Webhook on INSERT to public.orders.
// Sends:
//   1. Email to admin with full order details
//   2. Confirmation email to the client
//
// Required secrets (Supabase Dashboard → Edge Functions → Secrets):
//   RESEND_API_KEY   — from resend.com
//   ADMIN_EMAIL      — e.g. orders@pluralroaster.com
//   FROM_EMAIL       — e.g. noreply@pluralroaster.com (verified in Resend)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import webpush from "npm:web-push@3.6.7";
import { computeOrderVat, isServiceItem, lineNetHT, type VatItem } from "../_shared/order-vat.ts";
import type { MandateRow } from "../_shared/sellsy-mandates.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type OrderItem = {
  product_name: string;
  product_sku: string | null;
  quantity: number;
  price_per_kg: number;
  kind?: string | null;
  line_discount_percent?: number | null;
  products?: { sellsy_tax_rate: number | null } | null;
};

type Profile = { id: string; full_name: string | null; email: string | null };
type Company = { id: string; name: string | null; email: string | null };

async function sendEmail(
  apiKey: string,
  to: string,
  from: string,
  subject: string,
  html: string,
): Promise<void> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, html }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Resend error ${resp.status}: ${text}`);
  }
}

function toVatItem(item: OrderItem): VatItem {
  return {
    kind: item.kind,
    quantity: Number(item.quantity),
    price_per_kg: Number(item.price_per_kg),
    vat_rate: item.products?.sellsy_tax_rate ?? null,
    line_discount_percent: item.line_discount_percent ?? null,
  };
}

function fmtRate(rate: number): string {
  return String(Number(rate.toFixed(2)));
}

/** HT, one VAT line per rate, TTC: same figures as the app's order breakdown. */
function totalsTable(items: OrderItem[], discountPercent: number): string {
  const t = computeOrderVat(items.map(toVatItem), discountPercent);
  const vatRows = t.vatLines
    .map((v) => `<tr><td style="padding:6px 0;color:#666">VAT (${fmtRate(v.rate)}%)</td><td style="text-align:right">€${v.amount.toFixed(2)}</td></tr>`)
    .join("");
  return `<table style="width:100%;margin-top:8px;font-size:14px">
          <tr><td style="padding:6px 0;color:#666">Total HT</td><td style="text-align:right">€${t.totalHT.toFixed(2)}</td></tr>
          ${vatRows}
          <tr style="font-weight:700"><td style="padding:6px 0">Total TTC</td><td style="text-align:right">€${t.totalTTC.toFixed(2)}</td></tr>
        </table>`;
}

function orderTable(items: OrderItem[], discountPercent: number): string {
  const rows = items
    .map((item) => {
      const total = lineNetHT(toVatItem(item), discountPercent).toFixed(2);
      const service = isServiceItem(item);
      const qtyCell = service ? "1" : `${Number(item.quantity).toFixed(2)} kg`;
      const linePct = item.line_discount_percent != null ? Number(item.line_discount_percent) : discountPercent;
      const unitCell = service
        ? "—"
        : `€${Number(item.price_per_kg).toFixed(2)}/kg${linePct > 0 ? ` (-${fmtRate(linePct)}%)` : ""}`;
      return `
        <tr>
          <td style="padding:6px 12px;border-bottom:1px solid #eee">${item.product_name}</td>
          <td style="padding:6px 12px;border-bottom:1px solid #eee;color:#666">${item.product_sku ?? "—"}</td>
          <td style="padding:6px 12px;border-bottom:1px solid #eee;text-align:right">${qtyCell}</td>
          <td style="padding:6px 12px;border-bottom:1px solid #eee;text-align:right">${unitCell}</td>
          <td style="padding:6px 12px;border-bottom:1px solid #eee;text-align:right;font-weight:600">€${total}</td>
        </tr>`;
    })
    .join("");

  return `
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead>
        <tr style="background:#f5f5f5">
          <th style="padding:8px 12px;text-align:left;font-weight:600">Product</th>
          <th style="padding:8px 12px;text-align:left;font-weight:600;color:#666">SKU</th>
          <th style="padding:8px 12px;text-align:right;font-weight:600">Qty (kg)</th>
          <th style="padding:8px 12px;text-align:right;font-weight:600">€/kg</th>
          <th style="padding:8px 12px;text-align:right;font-weight:600">Total HT</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const resendKey = Deno.env.get("RESEND_API_KEY");
    const adminEmail = Deno.env.get("ADMIN_EMAIL");
    const fromEmail = Deno.env.get("FROM_EMAIL") ?? "noreply@pluralroaster.com";

    if (!resendKey || !adminEmail) {
      console.warn("[notify-new-order] Missing RESEND_API_KEY or ADMIN_EMAIL — skipping emails");
      return new Response(JSON.stringify({ skipped: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Webhook payload from Supabase DB webhook
    const payload = await req.json() as {
      type: string;
      table: string;
      record: Record<string, unknown>;
    };

    if (payload.type !== "INSERT" || payload.table !== "orders") {
      return new Response(JSON.stringify({ ignored: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const order = payload.record;
    const orderId = order.id as string;
    const userId = (order.user_id as string | null) ?? null;
    const companyId = (order.company_id as string | null) ?? null;
    const deliveryDate = order.delivery_date as string;
    const totalPrice = Number(order.total_price);
    const totalKg = Number(order.total_kg);
    const discountPercent = Number(order.discount_percent ?? 0);
    const notes = (order.notes as string | null) ?? null;

    // Fetch order items + client profile + company using service role
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(supabaseUrl, serviceKey);

    const [{ data: itemsRaw }, { data: profileRaw }, { data: companyRaw }] = await Promise.all([
      db.from("order_items").select("product_name,product_sku,quantity,price_per_kg,kind,line_discount_percent,products(sellsy_tax_rate)").eq("order_id", orderId),
      userId
        ? db.from("profiles").select("id,full_name,email").eq("id", userId).single()
        : Promise.resolve({ data: null }),
      companyId
        ? db.from("companies").select("id,name,email").eq("id", companyId).single()
        : Promise.resolve({ data: null }),
    ]);

    const items = (itemsRaw ?? []) as OrderItem[];
    const profile = profileRaw as Profile | null;
    const company = companyRaw as Company | null;

    // Prefer profile full_name, then company name, then email fallbacks
    const clientName = profile?.full_name ?? company?.name ?? profile?.email ?? company?.email ?? "Client";
    const clientEmail = profile?.email ?? company?.email ?? null;

    const ref = orderId.slice(0, 8).toUpperCase();

    // ── SEPA mandate alert (never blocks or breaks the order emails) ───────
    let mandateParts: { adminLine: string | null; subjectSuffix: string; pushSuffix: string; clientLine: string | null } = {
      adminLine: null,
      subjectSuffix: "",
      pushSuffix: "",
      clientLine: null,
    };
    if (companyId) {
      try {
        // Dynamic import: a missing mandate file in a deploy bundle must not stop the function booting.
        const { assertMandateReads, mandateEmailParts, resolveOrderMandateState } = await import("../_shared/order-mandate.ts");
        const { fetchCompanyMandates } = await import("../_shared/sellsy-mandates.ts");
        const { getSellsyToken, sellsyFetch } = await import("../_shared/sellsy-client.ts");
        const [linkRes, storedRes] = await Promise.all([
          db.from("companies").select("sellsy_id,mandate_exempt").eq("id", companyId).maybeSingle(),
          db.from("company_mandates").select("*").eq("company_id", companyId).maybeSingle(),
        ]);
        assertMandateReads(linkRes, storedRes);
        const { data: linkRaw } = linkRes;
        const { data: storedRaw } = storedRes;
        const link = linkRaw as { sellsy_id: string | null; mandate_exempt: boolean | null } | null;
        const sellsyId = link?.sellsy_id ?? null;
        const resolved = await resolveOrderMandateState({
          stored: (storedRaw as MandateRow | null) ?? null,
          exempt: link?.mandate_exempt === true,
          sellsyId,
          companyId,
          timeoutMs: 3000,
          fetchLive: async () => {
            const token = await getSellsyToken(3000);
            return fetchCompanyMandates(token, sellsyId!, 3000, sellsyFetch);
          },
        });
        if (resolved.fresh) {
          const { error: upsertErr } = await db
            .from("company_mandates")
            .upsert({ ...resolved.fresh, updated_at: new Date().toISOString(), last_error: null }, { onConflict: "company_id" });
          if (upsertErr) console.warn("[notify-new-order] mandate upsert failed:", upsertErr.message);
        }
        mandateParts = mandateEmailParts(resolved.state, resolved.reason);
      } catch (mandateErr) {
        console.warn(
          "[notify-new-order] mandate check failed:",
          mandateErr instanceof Error ? mandateErr.message : String(mandateErr),
        );
      }
    }

    // ── Admin notification email ───────────────────────────────────────────

    const adminHtml = `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a">
        <h2 style="margin:0 0 4px">New order received 🎉</h2>
        <p style="color:#666;margin:0 0 24px">Order #${ref} from <strong>${clientName}</strong></p>
        ${mandateParts.adminLine ? `<p style="color:#b42318;font-weight:600;margin:0 0 16px">${mandateParts.adminLine}</p>` : ""}

        ${orderTable(items, discountPercent)}

        ${totalsTable(items, discountPercent)}

        <hr style="border:none;border-top:1px solid #eee;margin:20px 0">
        <p style="font-size:14px;color:#444"><strong>Delivery date:</strong> ${deliveryDate}</p>
        <p style="font-size:14px;color:#444"><strong>Total weight:</strong> ${totalKg.toFixed(2)} kg</p>
        ${notes ? `<p style="font-size:14px;color:#444"><strong>Notes:</strong> ${notes}</p>` : ""}
        ${clientEmail ? `<p style="font-size:14px;color:#444"><strong>Client email:</strong> ${clientEmail}</p>` : ""}
      </div>`;

    await sendEmail(resendKey, adminEmail, fromEmail, `New order #${ref} — ${clientName}${mandateParts.subjectSuffix}`, adminHtml);

    // ── Client confirmation email ──────────────────────────────────────────

    if (clientEmail) {
      const clientHtml = `
        <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a">
          <h2 style="margin:0 0 4px">Your order has been confirmed ✅</h2>
          <p style="color:#666;margin:0 0 8px">Hi ${clientName}, we've received your order.</p>
          <p style="color:#666;margin:0 0 24px;font-size:14px">Reference: <strong>#${ref}</strong></p>

          ${orderTable(items, discountPercent)}

        ${totalsTable(items, discountPercent)}

          <hr style="border:none;border-top:1px solid #eee;margin:20px 0">
          <p style="font-size:14px;color:#444"><strong>Delivery date:</strong> ${deliveryDate}</p>
          ${notes ? `<p style="font-size:14px;color:#444"><strong>Your notes:</strong> ${notes}</p>` : ""}
          ${mandateParts.clientLine ? `<p style="font-size:14px;color:#b42318;margin-top:20px">${mandateParts.clientLine}</p>` : ""}
          <p style="font-size:14px;color:#666;margin-top:20px">
            Our team will process your order shortly. You will hear from us if anything changes.
          </p>
        </div>`;

      await sendEmail(resendKey, clientEmail, fromEmail, `Order confirmed — #${ref}`, clientHtml);
    }

    // ── Web Push fan-out ───────────────────────────────────────────────────
    const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@pluralroaster.com";

    let pushSent = 0;
    if (vapidPublicKey && vapidPrivateKey) {
      webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

      // Admins only: Kitchen users can also subscribe to push now, and must not get coffee orders.
      const { data: adminRows } = await db.from("user_roles").select("user_id").eq("role", "admin");
      const adminIds = (adminRows ?? []).map((r: { user_id: string }) => r.user_id);
      const { data: subscriptions } = adminIds.length
        ? await db
          .from("push_subscriptions")
          .select("endpoint, p256dh, auth")
          .in("user_id", adminIds)
        : { data: [] };

      const pushPayload = JSON.stringify({
        title: `New order — ${clientName}`,
        body: `${totalKg.toFixed(1)} kg · €${totalPrice.toFixed(0)} · Livraison ${deliveryDate}${mandateParts.pushSuffix}`,
        icon: "/favicon.png",
        badge: "/favicon.png",
        tag: `order-${orderId.slice(0, 8)}`,
        url: "/",
      });

      await Promise.allSettled(
        (subscriptions ?? []).map(async (sub) => {
          try {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              pushPayload,
            );
            pushSent++;
          } catch (pushErr: any) {
            console.warn("[notify-new-order] push failed:", sub.endpoint.slice(0, 40), pushErr?.statusCode);
            // 410 = subscription expired — clean it up
            if (pushErr?.statusCode === 410) {
              await db.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
            }
          }
        }),
      );
      console.log(`[notify-new-order] push sent to ${pushSent} subscription(s)`);
    } else {
      console.warn("[notify-new-order] Missing VAPID keys — skipping push");
    }

    return new Response(
      JSON.stringify({ success: true, orderId, notifiedAdmin: true, notifiedClient: !!clientEmail, pushSent }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[notify-new-order]", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
