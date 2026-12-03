import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRef } from "react";
import { render, screen, act, fireEvent } from "@testing-library/react";
import type { RefreshHandle } from "@/lib/sectionRefresh";

// ── Supabase fake: tables answer from h.table(name, callIndex); functions from h.fn(action, callIndex) ──
const h = vi.hoisted(() => ({
  calls: {} as Record<string, number>,
  table: (_t: string, _n: number): { data: unknown; error: unknown } => ({ data: [], error: null }),
  fn: (_a: string, _n: number): { data: unknown; error: unknown } => ({ data: { success: true }, error: null }),
  toast: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeChain = (table: string) => {
    let settled: Promise<unknown> | null = null;
    const result = () => {
      if (!settled) {
        const n = (h.calls[table] = (h.calls[table] ?? 0) + 1);
        settled = Promise.resolve(h.table(table, n));
      }
      return settled;
    };
    const chain: any = new Proxy(function () {}, {
      get: (_t, prop) => (prop === "then" ? (res: any, rej: any) => result().then(res, rej) : () => chain),
      apply: () => chain,
    });
    return chain;
  };
  return {
    supabase: {
      from: (t: string) => makeChain(t),
      functions: {
        invoke: async (_name: string, { body }: { body: { action: string } }) => {
          const key = `fn:${body.action}`;
          const n = (h.calls[key] = (h.calls[key] ?? 0) + 1);
          return h.fn(body.action, n);
        },
      },
      auth: {
        getUser: async () => ({ data: { user: { id: "admin" } }, error: null }),
        getSession: async () => ({ data: { session: { access_token: "t" } }, error: null }),
      },
    },
  };
});
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: h.toast }), toast: h.toast }));

import { PricingTiersView } from "@/components/PricingTiersView";
import { DeliveryDatesManager } from "@/components/DeliveryDatesManager";
import { UserManagementView } from "@/components/UserManagementView";

const tier = {
  id: "t1", name: "Palier Test", description: null, product_discount_percent: 5, delivery_discount_percent: 0,
  kg_discount_percent: 5, bag_discount_percent: 0, volume_threshold_kg: null, volume_kg_discount_percent: null, is_active: true,
};
const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const user = {
  userId: "u1", email: "barista@test.example", fullName: "Barista Test", role: "user", status: "active",
  invitedAt: null, lastSignIn: null, kitchenRole: null, cafeId: null, cafeName: null,
};

const fail = { data: null, error: { message: "network down" } };

beforeEach(() => {
  h.calls = {};
  h.toast.mockClear();
  h.table = () => ({ data: [], error: null });
  h.fn = () => ({ data: { success: true, users: [], cafes: [] }, error: null });
});

describe("Tarifs refresh handle", () => {
  it("refresh keeps an open dialog open and returns true", async () => {
    h.table = (t) => (t === "pricing_tiers" ? { data: [tier], error: null } : { data: [], error: null });
    const ref = createRef<RefreshHandle>();
    render(<PricingTiersView ref={ref} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /Nouveau palier/ }));
    expect(screen.getByText("Nouveau palier tarifaire")).toBeTruthy();
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(true);
    expect(screen.getByText("Nouveau palier tarifaire")).toBeTruthy();
  });

  it("refresh returns false on error, keeps rows, no own toast", async () => {
    h.table = (t, n) => (t === "pricing_tiers" ? (n === 1 ? { data: [tier], error: null } : fail) : { data: [], error: null });
    const ref = createRef<RefreshHandle>();
    render(<PricingTiersView ref={ref} />);
    await act(async () => {});
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(false);
    expect(screen.getAllByText("Palier Test").length).toBeGreaterThan(0);
    expect(h.toast).not.toHaveBeenCalled();
  });
});

describe("Dates de livraison refresh handle", () => {
  it("refresh keeps a typed date and returns true", async () => {
    h.table = () => ({ data: [{ id: "d1", date: future, is_default: false }], error: null });
    const ref = createRef<RefreshHandle>();
    const { container } = render(<DeliveryDatesManager ref={ref} />);
    await act(async () => {});
    const input = container.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2027-01-15" } });
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(true);
    expect((container.querySelector('input[type="date"]') as HTMLInputElement).value).toBe("2027-01-15");
  });

  it("refresh returns false on error and keeps rows", async () => {
    h.table = (_t, n) => (n === 1 ? { data: [{ id: "d1", date: future, is_default: false }], error: null } : fail);
    const ref = createRef<RefreshHandle>();
    const { container } = render(<DeliveryDatesManager ref={ref} />);
    await act(async () => {});
    const before = container.textContent;
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(false);
    expect(container.textContent).toBe(before);
    expect(h.toast).not.toHaveBeenCalled();
  });
});

describe("Équipe refresh handle", () => {
  it("refresh keeps the invite dialog open and returns true", async () => {
    h.fn = (action) => (action === "list" ? { data: { success: true, users: [user] }, error: null } : { data: { success: true, cafes: [] }, error: null });
    const ref = createRef<RefreshHandle>();
    render(<UserManagementView ref={ref} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /Inviter/ }));
    expect(screen.getByText("Inviter un membre")).toBeTruthy();
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(true);
    expect(screen.getByText("Inviter un membre")).toBeTruthy();
  });

  it("refresh returns false when users fail, keeps rows, no own toast", async () => {
    h.fn = (action, n) =>
      action === "list"
        ? n === 1 ? { data: { success: true, users: [user] }, error: null } : { data: null, error: { message: "down" } }
        : { data: { success: true, cafes: [] }, error: null };
    const ref = createRef<RefreshHandle>();
    render(<UserManagementView ref={ref} />);
    await act(async () => {});
    let ok: boolean | undefined;
    await act(async () => { ok = await ref.current!.refresh(); });
    expect(ok).toBe(false);
    expect(screen.getAllByText("Barista Test").length).toBeGreaterThan(0);
    expect(h.toast).not.toHaveBeenCalled();
  });
});
