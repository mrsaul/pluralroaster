import { describe, it, expect, vi } from "vitest";
import {
  buildMandateRows,
  extractMandateCompanyId,
  extractMandateStatus,
  fetchAllMandates,
  fetchCompanyMandates,
  assertMandatesUsable,
  chooseLinkPath,
  sendMandateRequest,
} from "../../supabase/functions/_shared/sellsy-mandates";
import { buildOwnerLinkEmail, escapeHtml } from "../../supabase/functions/_shared/mandate-email";

const m = (id: number, status: unknown, companyId: number | string = 100) => ({
  id,
  status,
  related: [{ id: companyId, name: "x", type: "company" }],
});
const NOW = "2026-11-28T10:07:00.000Z";

describe("extractors", () => {
  it("reads company id as string from related", () => {
    expect(extractMandateCompanyId(m(1, "active", 208))).toBe("208");
    expect(extractMandateCompanyId({ related: [{ type: "contact", id: 5 }, { type: "company", id: "77" }] })).toBe("77");
    expect(extractMandateCompanyId({ related: [] })).toBeNull();
    expect(extractMandateCompanyId(null)).toBeNull();
  });
  it("reads status only when string", () => {
    expect(extractMandateStatus({ status: "active" })).toBe("active");
    expect(extractMandateStatus({ status: 3 })).toBeNull();
  });
});

describe("buildMandateRows", () => {
  const companies = [
    { companyId: "A", sellsyId: "100" },
    { companyId: "B", sellsyId: "200" },
    { companyId: "C", sellsyId: null },
  ];
  it("builds signed / missing / unlinked rows", () => {
    const rows = buildMandateRows(companies, [m(1, "Échec"), m(2, "Actif")], NOW);
    expect(rows).toEqual([
      { company_id: "A", state: "signed", reason: null, sellsy_status: "Actif", sellsy_mandate_id: "2", checked_at: NOW },
      { company_id: "B", state: "missing", reason: null, sellsy_status: null, sellsy_mandate_id: null, checked_at: NOW },
      { company_id: "C", state: "unknown", reason: "unlinked", sellsy_status: null, sellsy_mandate_id: null, checked_at: NOW },
    ]);
  });
  it("unrecognised status gives unknown, reason null", () => {
    const rows = buildMandateRows([companies[0]], [m(1, "weird_code")], NOW);
    expect(rows[0].state).toBe("unknown");
    expect(rows[0].reason).toBeNull();
    expect(rows[0].sellsy_status).toBe("weird_code");
  });
});

describe("buildMandateRows mixed", () => {
  it("failed + unrecognised code gives unknown, not missing", () => {
    const rows = buildMandateRows([{ companyId: "A", sellsyId: "100" }], [m(1, "failed"), m(2, "weird_code")], NOW);
    expect(rows[0].state).toBe("unknown");
    expect(rows[0].sellsy_status).toBe("weird_code");
  });
});

describe("fetchAllMandates", () => {
  it("rejects on 206 with status only", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 206, ok: true, json: { data: [m(1, "active")] } });
    await expect(fetchAllMandates("t", fetcher)).rejects.toThrow("206");
  });
  it("rejects on 404", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 404, ok: false, json: {} });
    await expect(fetchAllMandates("t", fetcher)).rejects.toThrow("404");
  });
  it("pages until fewer than 100", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => m(i, "active"));
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, ok: true, json: { data: page1, pagination: { total: 129 } } })
      .mockResolvedValueOnce({ status: 200, ok: true, json: { data: [m(500, "active")], pagination: { total: 129 } } });
    const all = await fetchAllMandates("t", fetcher);
    expect(all).toHaveLength(101);
    expect(fetcher.mock.calls[0][0]).toBe("/v2/mandates?limit=100&offset=0");
    expect(fetcher.mock.calls[1][0]).toBe("/v2/mandates?limit=100&offset=100");
  });
});

describe("fetchCompanyMandates", () => {
  it("posts related_objects filter, never company_id", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, ok: true, json: { data: [m(1, "active")] } });
    const out = await fetchCompanyMandates("t", "208", 3000, fetcher);
    expect(out).toHaveLength(1);
    const [path, token, init] = fetcher.mock.calls[0];
    expect(path).toBe("/v2/mandates/search?limit=100");
    expect(token).toBe("t");
    expect(init.method).toBe("POST");
    expect(init.timeoutMs).toBe(3000);
    expect(JSON.parse(init.body)).toEqual({ filters: { related_objects: [{ type: "company", id: 208 }] } });
  });
  it("throws on non-200", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 500, ok: false, json: {} });
    await expect(fetchCompanyMandates("t", "208", 3000, fetcher)).rejects.toThrow("500");
  });
});

describe("chooseLinkPath", () => {
  const base = { stateSigned: false, exempt: false, claimed: true, mainContact: true, sendResult: { sent: false, reason: "unsupported" } as const };
  it("signed -> not_needed", () => expect(chooseLinkPath({ ...base, stateSigned: true })).toBe("not_needed"));
  it("exempt -> not_needed", () => expect(chooseLinkPath({ ...base, exempt: true })).toBe("not_needed"));
  it("not claimed -> already_requested", () => expect(chooseLinkPath({ ...base, claimed: false })).toBe("already_requested"));
  it("no main contact -> owner_notified", () => expect(chooseLinkPath({ ...base, mainContact: false, sendResult: { sent: true } })).toBe("owner_notified"));
  it("send unsupported -> owner_notified", () => expect(chooseLinkPath(base)).toBe("owner_notified"));
  it("send error -> owner_notified", () => expect(chooseLinkPath({ ...base, sendResult: { sent: false, reason: "error" } })).toBe("owner_notified"));
  it("send ok -> sent", () => expect(chooseLinkPath({ ...base, sendResult: { sent: true } })).toBe("sent"));
});

describe("sendMandateRequest", () => {
  it("is unsupported and does not call Sellsy", async () => {
    expect(await sendMandateRequest("t", "208", "5", null)).toEqual({ sent: false, reason: "unsupported" });
  });
});

describe("owner link email", () => {
  const args = { companyName: "Café <script>alert(1)</script>", requesterName: "Jo & Co", requesterEmail: "jo@x.fr", reasonLine: "envoi automatique indisponible", mainContactName: "Ana Diaz" };
  it("subject is verbatim", () => {
    expect(buildOwnerLinkEmail({ ...args, companyName: "Café Rio" }).subject).toBe("Client Café Rio demande le lien de signature du mandat");
  });
  it("escapes html everywhere", () => {
    const { html, subject } = buildOwnerLinkEmail(args);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Jo &amp; Co");
    expect(html).toContain("Contact principal Sellsy : Ana Diaz");
    expect(html).toContain("Envoyez l'invitation au mandat depuis Sellsy (fiche client → Prélèvement).");
    expect(subject).toContain("<script>");
  });
  it("handles missing main contact", () => {
    expect(buildOwnerLinkEmail({ ...args, mainContactName: null }).html).toContain("pas de contact principal dans Sellsy");
  });
  it("escapeHtml", () => expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;"));
});

describe("empty or changed Sellsy response guards", () => {
  it("fetchAllMandates throws when the body has no data array", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, ok: true, json: { items: [] } });
    await expect(fetchAllMandates("t", fetcher)).rejects.toThrow("no data array");
  });
  it("fetchCompanyMandates throws when the body has no data array", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, ok: true, json: "oops" });
    await expect(fetchCompanyMandates("t", "208", 3000, fetcher)).rejects.toThrow("no data array");
  });
  it("fetchAllMandates throws when total > 0 but nothing accumulated", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, ok: true, json: { data: [], pagination: { total: 42 } } });
    await expect(fetchAllMandates("t", fetcher)).rejects.toThrow();
  });
  it("fetchAllMandates accepts a genuinely empty account", async () => {
    const fetcher = vi.fn().mockResolvedValue({ status: 200, ok: true, json: { data: [], pagination: { total: 0 } } });
    await expect(fetchAllMandates("t", fetcher)).resolves.toEqual([]);
  });
  it("assertMandatesUsable throws when mandates exist but none has a company id", () => {
    expect(() => assertMandatesUsable([{ id: 1, status: "active" }, { id: 2, related: [] }])).toThrow();
  });
  it("assertMandatesUsable passes for empty list and when at least one has a company id", () => {
    expect(() => assertMandatesUsable([])).not.toThrow();
    expect(() => assertMandatesUsable([{ id: 1 }, m(2, "active")])).not.toThrow();
  });
});
