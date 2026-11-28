import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  getUser: vi.fn(),
  invoke: vi.fn(),
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  eqCalls: [] as unknown[][],
  updates: [] as { table: string; patch: unknown }[],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: h.getUser },
    functions: { invoke: h.invoke },
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "limit", "not", "order"]) chain[m] = () => chain;
      chain.eq = (...a: unknown[]) => {
        h.eqCalls.push(a);
        return Object.assign(Promise.resolve(h.tables[table]), chain);
      };
      chain.update = (patch: unknown) => {
        h.updates.push({ table, patch });
        return chain;
      };
      chain.maybeSingle = () => Promise.resolve(h.tables[table]);
      return chain;
    },
  },
}));

import { getMyMandate, requestMandateLink, checkMandateNow, setMandateExempt } from "@/services/mandate";

const ok = (data: unknown) => ({ data, error: null });

function setup(t: Partial<Record<"contacts" | "company_mandates" | "companies", { data: unknown; error: unknown }>>) {
  h.getUser.mockResolvedValue({ data: { user: { id: "u1" } } });
  h.tables = {
    contacts: ok({ company_id: "c1" }),
    company_mandates: ok({ state: "missing", link_requested_at: null }),
    companies: ok({ mandate_exempt: false }),
    ...t,
  };
}

describe("getMyMandate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null without an auth user", async () => {
    h.getUser.mockResolvedValue({ data: { user: null } });
    expect(await getMyMandate()).toBeNull();
  });
  it("returns null without a contact", async () => {
    setup({ contacts: ok(null) });
    expect(await getMyMandate()).toBeNull();
  });
  it("returns the state for a normal company", async () => {
    setup({});
    expect(await getMyMandate()).toEqual({ state: "missing", exempt: false, linkRequestedAt: null });
  });
  it("unknown when there is no mandate row", async () => {
    setup({ company_mandates: ok(null), companies: ok({ mandate_exempt: true }) });
    expect(await getMyMandate()).toEqual({ state: "unknown", exempt: true, linkRequestedAt: null });
  });
  it("unknown and not exempt when the companies row is null (fail closed)", async () => {
    setup({ companies: ok(null) });
    expect(await getMyMandate()).toEqual({ state: "unknown", exempt: false, linkRequestedAt: null });
  });
  it("exempt true is reported", async () => {
    setup({ companies: ok({ mandate_exempt: true }) });
    expect((await getMyMandate())?.exempt).toBe(true);
  });
  it.each(["contacts", "company_mandates", "companies"] as const)("throws on a %s read error", async (t) => {
    setup({ [t]: { data: null, error: new Error("rls") } });
    await expect(getMyMandate()).rejects.toThrow();
  });
});

describe("requestMandateLink", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when invoke returns an error", async () => {
    h.invoke.mockResolvedValue({ data: null, error: new Error("502") });
    await expect(requestMandateLink()).rejects.toThrow();
  });
  it("throws when the body has no string result", async () => {
    h.invoke.mockResolvedValue({ data: { result: 1 }, error: null });
    await expect(requestMandateLink()).rejects.toThrow();
  });
  it("returns owner_notified", async () => {
    h.invoke.mockResolvedValue({ data: { result: "owner_notified" }, error: null });
    expect(await requestMandateLink()).toEqual({ result: "owner_notified" });
    expect(h.invoke).toHaveBeenCalledWith("sellsy-mandates", { body: { mode: "request-link" } });
  });
});

describe("checkMandateNow", () => {
  beforeEach(() => vi.clearAllMocks());
  it("invokes mode check with the company id and returns the row", async () => {
    h.invoke.mockResolvedValue({ data: { state: "signed" }, error: null });
    expect(await checkMandateNow("c9")).toEqual({ state: "signed" });
    expect(h.invoke).toHaveBeenCalledWith("sellsy-mandates", { body: { mode: "check", company_id: "c9" } });
  });
  it("throws on error", async () => {
    h.invoke.mockResolvedValue({ data: null, error: new Error("403") });
    await expect(checkMandateNow("c9")).rejects.toThrow();
  });
});

describe("setMandateExempt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.eqCalls = [];
    h.updates = [];
  });
  it("updates companies.mandate_exempt for the company", async () => {
    h.tables = { companies: ok(null) };
    await setMandateExempt("c9", true);
    expect(h.updates).toEqual([{ table: "companies", patch: { mandate_exempt: true } }]);
    expect(h.eqCalls).toEqual([["id", "c9"]]);
  });
  it("throws on error", async () => {
    h.tables = { companies: { data: null, error: new Error("rls") } };
    await expect(setMandateExempt("c9", false)).rejects.toThrow();
  });
});
