import { describe, it, expect, vi } from "vitest";
import { resolveOrderMandateState, mandateEmailParts, assertMandateReads } from "../../supabase/functions/_shared/order-mandate";
import type { MandateRow } from "../../supabase/functions/_shared/sellsy-mandates";

const stored: MandateRow = {
  company_id: "c1", state: "pending", reason: null, sellsy_status: "soumis",
  sellsy_mandate_id: "9", checked_at: "2026-11-01T00:00:00Z",
};
const base = { stored, exempt: false, sellsyId: "208", timeoutMs: 50, companyId: "c1" };

describe("resolveOrderMandateState", () => {
  it("returns stored state within 200ms when fetchLive never resolves", async () => {
    const t0 = Date.now();
    const r = await resolveOrderMandateState({ ...base, fetchLive: () => new Promise(() => {}) });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(r).toEqual({ state: "pending", reason: null, fresh: null });
  });
  it("falls back to stored when fetchLive rejects", async () => {
    const r = await resolveOrderMandateState({ ...base, fetchLive: () => Promise.reject(new Error("boom")) });
    expect(r.state).toBe("pending");
    expect(r.fresh).toBeNull();
  });
  it("falls back to unknown/unchecked with no stored row", async () => {
    const r = await resolveOrderMandateState({ ...base, stored: null, fetchLive: () => Promise.reject(new Error("x")) });
    expect(r).toEqual({ state: "unknown", reason: "unchecked", fresh: null });
  });
  it("exempt never calls fetchLive", async () => {
    const fetchLive = vi.fn();
    const r = await resolveOrderMandateState({ ...base, exempt: true, fetchLive });
    expect(fetchLive).not.toHaveBeenCalled();
    expect(r.state).toBe("signed");
    expect(r.fresh).toBeNull();
  });
  it("no sellsyId is unknown/unlinked without fetching", async () => {
    const fetchLive = vi.fn();
    const r = await resolveOrderMandateState({ ...base, sellsyId: null, fetchLive });
    expect(fetchLive).not.toHaveBeenCalled();
    expect(r).toEqual({ state: "unknown", reason: "unlinked", fresh: null });
  });
  it("uses the live result and returns a fresh row", async () => {
    const live = [{ id: 5, status: "active", related: [{ type: "company", id: 208 }] }];
    const r = await resolveOrderMandateState({ ...base, stored: null, companyId: "c1", fetchLive: async () => live });
    expect(r.state).toBe("signed");
    expect(r.fresh?.company_id).toBe("c1");
    expect(r.fresh?.state).toBe("signed");
  });
});

describe("mandateEmailParts", () => {
  it("signed is all empty", () => {
    expect(mandateEmailParts("signed", null)).toEqual({ adminLine: null, subjectSuffix: "", pushSuffix: "", clientLine: null });
  });
  it("pending copy (no client reminder)", () => {
    const p = mandateEmailParts("pending", null);
    expect(p.adminLine).toBe("⚠ Mandat de prélèvement non signé — en attente de confirmation");
    expect(p.clientLine).toBeNull();
    expect(p.subjectSuffix).toBe(" — ⚠ mandat non signé");
    expect(p.pushSuffix).toBe(" · ⚠ Mandat non signé");
  });
  it("missing has clientLine", () => {
    const p = mandateEmailParts("missing", null);
    expect(p.adminLine).toBe("⚠ Mandat de prélèvement non signé — aucun mandat");
    expect(p.clientLine).toBe("Rappel : votre mandat de prélèvement SEPA n'est pas encore signé. Il est obligatoire pour régler vos factures.");
  });
  it("unknown has no clientLine", () => {
    const a = mandateEmailParts("unknown", "unlinked");
    expect(a.clientLine).toBeNull();
    expect(a.adminLine).toBe("⚠ Mandat de prélèvement non signé — client non lié à Sellsy");
    expect(mandateEmailParts("unknown", "unchecked").adminLine).toBe("⚠ Mandat de prélèvement non signé — statut non vérifié");
  });
});

describe("assertMandateReads", () => {
  it("throws on a read error, so the caller keeps empty parts", () => {
    expect(() => assertMandateReads({ error: null }, { error: { message: "42703" } })).toThrow("42703");
  });
  it("does not throw when there is no error (even with no row)", () => {
    expect(() => assertMandateReads({ error: null }, { error: null })).not.toThrow();
  });
});
