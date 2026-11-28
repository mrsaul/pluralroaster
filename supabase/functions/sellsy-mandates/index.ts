// PluralPro — Sellsy SEPA mandates. Deployed with verify_jwt=false; admin check is done here.
// Mode `probe` (read-only): reports shape of Sellsy's mandate API. Returns only
// status codes, key names, counts and status-like values. Never personal data.
import { corsHeaders, errorResponse, getSellsyToken, requireAdmin, sellsyFetch, SellsyTimeoutError } from "../_shared/sellsy-client.ts";
import { describeRelated, describeShape, linkHosts } from "../_shared/sellsy-probe.ts";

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

const SEARCH_ATTEMPTS: { body_shape_label: string; body: unknown }[] = [
  { body_shape_label: "filters.related_objects[{type,id}]", body: { filters: { related_objects: [{ type: "company", id: SAUL_TEST_SELLSY_ID }] } } },
  { body_shape_label: "filters.related_objects[{type,ids[]}]", body: { filters: { related_objects: [{ type: "company", ids: [SAUL_TEST_SELLSY_ID] }] } } },
  { body_shape_label: "filters.company_id", body: { filters: { company_id: SAUL_TEST_SELLSY_ID } } },
];

async function runProbe(token: string) {
  const opts = { timeoutMs: PROBE_TIMEOUT_MS };

  const list = await sellsyFetch("/v2/mandates?limit=100", token, opts);
  const shape = describeShape(list.json);

  const attempts = [];
  for (const attempt of SEARCH_ATTEMPTS) {
    const res = await sellsyFetch("/v2/mandates/search?limit=100", token, {
      ...opts,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attempt.body),
    });
    const s = describeShape(res.json);
    attempts.push({ body_shape_label: attempt.body_shape_label, status: res.status, count: s.count, statuses: s.status_values });
  }
  // Keep the first attempt that returned 2xx (else the first) as the headline result.
  const best = attempts.find((a) => a.status >= 200 && a.status < 300) ?? attempts[0];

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
  let mandateEmailRender: Record<string, unknown> = { skipped: "no main_contact_id" };
  if (mainContactId !== null) {
    const c = await sellsyFetch(`/v2/contacts/${mainContactId}`, token, opts);
    const cj = isRecord(c.json) ? c.json : {};
    company208Contact = {
      has_main_contact: true,
      status: c.status,
      field_names: Object.keys(cj).sort(),
      email_is_owner: cj.email === OWNER_EMAIL,
    };
    // render only: POST to the system-template endpoint does not send anything
    const render = await sellsyFetch(RENDER_PATH, token, {
      ...opts,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ related: [{ type: "company", id: SAUL_TEST_SELLSY_ID }], contact: { id: mainContactId, type: "contact" } }),
    });
    const rj = isRecord(render.json) ? render.json : {};
    mandateEmailRender = {
      status: render.status,
      subject_length: typeof rj.subject === "string" ? rj.subject.length : null,
      content_length: typeof rj.content === "string" ? rj.content.length : null,
      content_link_hosts: typeof rj.content === "string" ? linkHosts(rj.content) : [],
    };
  }
  const renderNoContact = await sellsyFetch(RENDER_PATH, token, {
    ...opts,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ related: [{ type: "company", id: SAUL_TEST_SELLSY_ID }] }),
  });
  mandateEmailRender = { ...mandateEmailRender, without_contact: { status: renderNoContact.status } };

  const emailA = await sellsyFetch("/v2/email/templates?limit=1", token, opts);
  const emailB = await sellsyFetch("/v2/email-templates?limit=1", token, opts);

  return {
    list_status: list.status,
    search_status: best.status,
    fields: shape.fields,
    nested_fields: shape.nested_fields,
    status_values: shape.status_values,
    count: shape.count,
    company_208: { search_status: best.status, count: best.count, statuses: best.statuses, attempts },
    company_208_main_contact: {
      has_contact: isRecord(contact) && contactFieldNames.length > 0,
      field_names: contactFieldNames,
      company_field_names: Object.keys(companyJson).sort(),
    },
    related_shape: rel.related_shape,
    related_filter_check: relatedFilterCheck,
    pagination,
    company_208_contact: company208Contact,
    mandate_email_render: mandateEmailRender,
    email_capability: {
      "GET /v2/email/templates": emailA.status,
      "GET /v2/email-templates": emailB.status,
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    await requireAdmin(req);

    const body: { mode?: string } = (await req.json().catch(() => ({}))) ?? {};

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
