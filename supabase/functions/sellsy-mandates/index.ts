// PluralPro — Sellsy SEPA mandates. Deployed with verify_jwt=false; admin check is done here.
// Mode `probe` (read-only): reports shape of Sellsy's mandate API. Returns only
// status codes, key names, counts and status-like values. Never personal data.
import { corsHeaders, errorResponse, getSellsyToken, requireAdmin, requireUser, sellsyFetch, SellsyTimeoutError } from "../_shared/sellsy-client.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { buildMandateRows, chooseLinkPath, fetchAllMandates, fetchCompanyMandates, sendMandateRequest, type CompanyLink } from "../_shared/sellsy-mandates.ts";
import { mandateCountsAsSigned, type MandateState } from "../_shared/mandate-state.ts";
import { buildOwnerLinkEmail } from "../_shared/mandate-email.ts";
import { describeRelated, describeShape, linkHosts, safeErrorMessage } from "../_shared/sellsy-probe.ts";

const CHECK_TIMEOUT_MS = 10000;

function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase service env is not configured");
  return createClient(url, key);
}

// deno-lint-ignore no-explicit-any
type Db = any;

async function loadCompanies(db: Db, onlyId?: string): Promise<CompanyLink[]> {
  const out: CompanyLink[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from("companies").select("id, sellsy_id").or("archived.is.null,archived.eq.false");
    if (onlyId) q = q.eq("id", onlyId);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw new Error(`Companies load failed: ${error.message}`);
    for (const c of data ?? []) out.push({ companyId: String(c.id), sellsyId: c.sellsy_id ? String(c.sellsy_id) : null });
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function runSync(db: Db) {
  const { data: run, error: runErr } = await db.from("mandate_sync_runs").insert({}).select("id").single();
  if (runErr) throw new Error(`Sync run insert failed: ${runErr.message}`);
  try {
    const token = await getSellsyToken();
    const mandates = await fetchAllMandates(token);
    const companies = await loadCompanies(db);
    const now = new Date().toISOString();
    // No link_requested_at / last_error keys: upsert leaves them untouched.
    const rows = buildMandateRows(companies, mandates, now).map((r) => ({ ...r, updated_at: now }));
    // Single request = single statement = atomic: all rows or none.
    const { error } = await db.from("company_mandates").upsert(rows, { onConflict: "company_id" });
    if (error) throw new Error(`Upsert failed: ${error.message}`);
    await db.from("mandate_sync_runs").update({ finished_at: new Date().toISOString(), ok: true, companies_checked: rows.length }).eq("id", run.id);
    return { ok: true, companies_checked: rows.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    await db.from("mandate_sync_runs").update({ finished_at: new Date().toISOString(), ok: false, error: message }).eq("id", run.id);
    return { ok: false, error: message };
  }
}

async function runCheck(db: Db, companyId: string) {
  const [company] = await loadCompanies(db, companyId);
  if (!company) return { status: 404, body: { error: "Company not found" } };
  try {
    let mandates: unknown[] = [];
    if (company.sellsyId) {
      const token = await getSellsyToken(CHECK_TIMEOUT_MS);
      mandates = await fetchCompanyMandates(token, company.sellsyId, CHECK_TIMEOUT_MS);
    }
    const now = new Date().toISOString();
    const [row] = buildMandateRows([company], mandates, now);
    const { data, error } = await db
      .from("company_mandates")
      .upsert({ ...row, updated_at: now, last_error: null }, { onConflict: "company_id" })
      .select()
      .single();
    if (error) throw new Error(`Upsert failed: ${error.message}`);
    return { status: 200, body: data };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    await db.from("company_mandates").update({ last_error: message, updated_at: new Date().toISOString() }).eq("company_id", companyId);
    return { status: 502, body: { error: message } };
  }
}

async function isCronCall(req: Request, db: Db): Promise<boolean> {
  const secret = req.headers.get("x-mandate-cron-secret");
  if (!secret) return false;
  const { data, error } = await db.rpc("mandate_cron_secret_ok", { p_secret: secret });
  return !error && data === true;
}

const SAUL_TEST_SELLSY_ID = 208;
const PROBE_TIMEOUT_MS = 15000;
const OWNER_EMAIL = "saulsuazaarango@gmail.com";
// Render-only endpoint (returns subject/content, sends nothing). Never call /v2/email/send.
const RENDER_PATH = "/v2/email/system-templates/gocardless_mandate_request";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

async function runProbe(token: string) {
  const opts = { timeoutMs: PROBE_TIMEOUT_MS };

  const list = await sellsyFetch("/v2/mandates?limit=100", token, opts);
  const shape = describeShape(list.json);

  const company = await sellsyFetch(`/v2/companies/${SAUL_TEST_SELLSY_ID}`, token, opts);
  const companyJson = isRecord(company.json) ? company.json : {};
  const contact = companyJson.main_contact ?? companyJson.mainContact ?? companyJson.contact ?? null;
  const contactFieldNames = isRecord(contact) ? Object.keys(contact).sort() : [];

  // related shape + filter check (never returns the company id)
  const rel = describeRelated(list.json);
  let relatedFilterCheck: unknown = { skipped: "no company related item found" };
  if (rel.firstCompanyId !== null) {
    const r = await sellsyFetch("/v2/mandates/search?limit=100", token, {
      ...opts,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filters: { related_objects: [{ type: "company", id: rel.firstCompanyId }] } }),
    });
    relatedFilterCheck = { status: r.status, count: describeShape(r.json).count };
  }
  const pag = isRecord(list.json) && isRecord(list.json.pagination) ? list.json.pagination : null;
  const pagination = {
    keys: pag ? Object.keys(pag).sort() : [],
    total: pag && typeof pag.total === "number" ? pag.total : null,
  };

  // company 208 contact
  const mainContactId = typeof companyJson.main_contact_id === "number" ? companyJson.main_contact_id : null;
  let company208Contact: Record<string, unknown> = { has_main_contact: mainContactId !== null };
  let renderVariants: unknown = { skipped: "no main_contact_id" };
  if (mainContactId !== null) {
    const c = await sellsyFetch(`/v2/contacts/${mainContactId}`, token, opts);
    const cj = isRecord(c.json) ? c.json : {};
    company208Contact = {
      has_main_contact: true,
      status: c.status,
      field_names: Object.keys(cj).sort(),
      email_is_owner: cj.email === OWNER_EMAIL,
    };
    const C = mainContactId;
    const K = SAUL_TEST_SELLSY_ID;
    const variants: { label: string; body: unknown }[] = [
      { label: "A", body: { related: [{ type: "company", id: K }, { type: "contact", id: C }] } },
      { label: "B", body: { related: [{ type: "contact", id: C }] } },
      { label: "C", body: { related: [{ type: "company", id: K }], contact: { id: C, type: "people" } } },
      { label: "D", body: { related: [{ type: "individual", id: K }], contact: { id: C, type: "contact" } } },
      { label: "E", body: { related: [{ type: "company", id: K }], contact: { id: K, type: "company" } } },
      { label: "F", body: { related: [{ type: "contact", id: C }], contact: { id: K, type: "company" } } },
    ];
    const results = [];
    // render only: the system-template endpoint returns subject/content and sends nothing
    for (const v of variants) {
      const render = await sellsyFetch(RENDER_PATH, token, {
        ...opts,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(v.body),
      });
      const rj = isRecord(render.json) ? render.json : {};
      results.push({
        label: v.label,
        status: render.status,
        subject_length: typeof rj.subject === "string" ? rj.subject.length : null,
        content_length: typeof rj.content === "string" ? rj.content.length : null,
        content_link_hosts: typeof rj.content === "string" ? linkHosts(rj.content) : [],
        error_message: render.ok ? null : safeErrorMessage(render.json),
      });
      if (render.ok) break;
    }
    renderVariants = results;
  }

  return {
    list_status: list.status,
    search_status: (relatedFilterCheck as { status?: number }).status ?? null,
    fields: shape.fields,
    nested_fields: shape.nested_fields,
    status_values: shape.status_values,
    count: shape.count,
    company_208_main_contact: {
      has_contact: isRecord(contact) && contactFieldNames.length > 0,
      field_names: contactFieldNames,
      company_field_names: Object.keys(companyJson).sort(),
    },
    related_shape: rel.related_shape,
    related_filter_check: relatedFilterCheck,
    pagination,
    company_208_contact: company208Contact,
    render_variants: renderVariants,
  };
}

const LINK_LOOKUP_TIMEOUT_MS = 5000;

/** Best effort: main contact id + display name from Sellsy. Never throws. */
async function lookupMainContact(sellsyId: string): Promise<{ id: string; name: string | null } | null> {
  try {
    const deadline = Date.now() + LINK_LOOKUP_TIMEOUT_MS;
    const token = await getSellsyToken(LINK_LOOKUP_TIMEOUT_MS);
    const left = () => Math.max(500, deadline - Date.now());
    const co = await sellsyFetch(`/v2/companies/${encodeURIComponent(sellsyId)}`, token, { timeoutMs: left() });
    const cid = isRecord(co.json) ? co.json.main_contact_id : null;
    if (co.status !== 200 || (typeof cid !== "number" && typeof cid !== "string")) return null;
    const ct = await sellsyFetch(`/v2/contacts/${cid}`, token, { timeoutMs: left() });
    const cj = isRecord(ct.json) ? ct.json : {};
    const name = [cj.first_name, cj.last_name].filter((x): x is string => typeof x === "string" && !!x).join(" ");
    return { id: String(cid), name: name || null };
  } catch {
    return null;
  }
}

async function sendOwnerEmail(subject: string, html: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const to = Deno.env.get("ADMIN_EMAIL");
  const from = Deno.env.get("FROM_EMAIL") ?? "noreply@pluralroaster.com";
  if (!apiKey || !to) throw new Error("Resend not configured");
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, html }),
  });
  if (!resp.ok) throw new Error(`Resend error ${resp.status}`);
}

async function runRequestLink(db: Db, user: { userId: string; email: string | null }) {
  // Company comes only from the caller's contacts row, never from the body.
  const { data: contact } = await db
    .from("contacts")
    .select("company_id, first_name, last_name")
    .eq("user_id", user.userId)
    .not("company_id", "is", null)
    .limit(1)
    .maybeSingle();
  if (!contact?.company_id) return { status: 403, body: { error: "no_company" } };
  const companyId = String(contact.company_id);

  const { data: company } = await db
    .from("companies")
    .select("name, sellsy_id, mandate_exempt")
    .eq("id", companyId)
    .maybeSingle();
  if (!company) return { status: 403, body: { error: "no_company" } };
  const { data: mandate } = await db
    .from("company_mandates")
    .select("state")
    .eq("company_id", companyId)
    .maybeSingle();
  const state = (mandate?.state ?? "missing") as MandateState;
  const exempt = company.mandate_exempt === true;
  const stateSigned = mandateCountsAsSigned(state, false);

  if (stateSigned || exempt) {
    return { status: 200, body: { result: chooseLinkPath({ stateSigned, exempt, claimed: false, mainContact: false, sendResult: { sent: false, reason: "unsupported" } }) } };
  }

  const { data: claimed, error: claimErr } = await db.rpc("claim_mandate_link_request", { p_company_id: companyId });
  if (claimErr) throw new Error(`Claim failed: ${claimErr.message}`);
  if (claimed !== true) return { status: 200, body: { result: "already_requested" } };

  const main = company.sellsy_id ? await lookupMainContact(String(company.sellsy_id)) : null;
  // Sellsy sending is unsupported this release (see sendMandateRequest); owner is always notified.
  const sendResult = await sendMandateRequest("", String(company.sellsy_id ?? ""), main?.id ?? null, null);
  const kind = chooseLinkPath({ stateSigned, exempt, claimed: true, mainContact: !!main, sendResult });
  if (kind === "sent") return { status: 200, body: { result: "sent", recipient: main?.name?.split(" ")[0] ?? "" } };

  const { data: profile } = await db.from("profiles").select("full_name, email").eq("id", user.userId).maybeSingle();
  const contactName = [contact.first_name, contact.last_name].filter(Boolean).join(" ");
  const { subject, html } = buildOwnerLinkEmail({
    companyName: String(company.name ?? ""),
    requesterName: profile?.full_name || contactName || null,
    requesterEmail: profile?.email ?? user.email,
    reasonLine: main ? "envoi automatique indisponible" : "pas de contact principal dans Sellsy",
    mainContactName: main?.name ?? null,
  });
  try {
    await sendOwnerEmail(subject, html);
  } catch (err) {
    console.error("request-link owner email failed:", err instanceof Error ? err.message : "unknown");
    // Release the claim so the client can retry.
    await db.from("company_mandates").update({ link_requested_at: null }).eq("company_id", companyId);
    return { status: 502, body: { error: "notify_failed" } };
  }
  return { status: 200, body: { result: "owner_notified" } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const body: { mode?: string; company_id?: string } = (await req.json().catch(() => ({}))) ?? {};

    if (body.mode === "sync") {
      const db = serviceClient();
      if (!(await isCronCall(req, db))) await requireAdmin(req);
      return jsonResponse(await runSync(db));
    }

    if (body.mode === "request-link") {
      const user = await requireUser(req);
      const result = await runRequestLink(serviceClient(), user);
      return jsonResponse(result.body, result.status);
    }

    await requireAdmin(req);

    if (body.mode === "check") {
      if (typeof body.company_id !== "string" || !body.company_id) return errorResponse(400, "company_id required");
      const result = await runCheck(serviceClient(), body.company_id);
      return jsonResponse(result.body, result.status);
    }

    if (body.mode !== "probe") return errorResponse(400, "Unknown mode");

    const token = await getSellsyToken();
    return jsonResponse(await runProbe(token));
  } catch (err) {
    if (err instanceof Response) return err;
    if (err instanceof SellsyTimeoutError) return errorResponse(504, "Sellsy timeout");
    console.error("sellsy-mandates error:", err instanceof Error ? err.message : "unknown");
    return errorResponse(500, "Internal error");
  }
});
