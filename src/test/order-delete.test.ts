import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  calls: [] as { method: string; args: unknown[] }[],
  result: { data: [{ id: "o1" }], error: null } as { data: unknown; error: unknown },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => {
      h.calls.push({ method: "from", args });
      const chain: Record<string, unknown> = {};
      for (const m of ["delete", "eq"]) {
        chain[m] = (...a: unknown[]) => {
          h.calls.push({ method: m, args: a });
          return chain;
        };
      }
      chain.select = (...a: unknown[]) => {
        h.calls.push({ method: "select", args: a });
        return Promise.resolve(h.result);
      };
      return chain;
    },
  },
}));

import { deleteOrderById, afterOrderDeleted } from "@/services/orders";

describe("deleteOrderById", () => {
  beforeEach(() => {
    h.calls = [];
    h.result = { data: [{ id: "o1" }], error: null };
  });

  it("deletes only the orders row, once", async () => {
    await deleteOrderById("o1");
    const froms = h.calls.filter((c) => c.method === "from");
    expect(froms).toEqual([{ method: "from", args: ["orders"] }]);
    expect(h.calls.find((c) => c.method === "delete")).toBeTruthy();
    expect(h.calls.find((c) => c.method === "eq")?.args).toEqual(["id", "o1"]);
    expect(h.calls.find((c) => c.method === "select")?.args).toEqual(["id"]);
  });

  it("throws when no row was deleted", async () => {
    h.result = { data: [], error: null };
    await expect(deleteOrderById("o1")).rejects.toThrow(/introuvable/);
  });

  it("throws the supabase error", async () => {
    h.result = { data: null, error: { message: "denied" } };
    await expect(deleteOrderById("o1")).rejects.toThrow("denied");
  });
});

describe("afterOrderDeleted", () => {
  const orders = [{ id: "a" }, { id: "b" }];

  it("closes the order that was open when it is deleted", () => {
    expect(afterOrderDeleted(orders, "b", "b")).toEqual({ orders: [{ id: "a" }], selectedId: null });
  });

  it("keeps another open order", () => {
    expect(afterOrderDeleted(orders, "a", "b")).toEqual({ orders: [{ id: "a" }], selectedId: "a" });
  });
});
