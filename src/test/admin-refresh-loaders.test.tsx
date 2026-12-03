import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { stockKeys, silentResult } from "@/lib/sectionRefresh";

// ── Supabase fake: every query resolves from h.respond(table, callIndex) ──────
const h = vi.hoisted(() => ({
  calls: {} as Record<string, number>,
  respond: (_table: string, _n: number): { data: unknown; error: unknown } => ({ data: [], error: null }),
  toast: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeChain = (table: string) => {
    let settled: Promise<unknown> | null = null;
    const result = () => {
      if (!settled) {
        const n = (h.calls[table] = (h.calls[table] ?? 0) + 1);
        settled = Promise.resolve(h.respond(table, n));
      }
      return settled;
    };
    const chain: any = new Proxy(function () {}, {
      get: (_t, prop) => {
        if (prop === "then") return (res: any, rej: any) => result().then(res, rej);
        if (prop === "single" || prop === "maybeSingle") return () => result().then((r: any) => ({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data }));
        return () => chain;
      },
      apply: () => chain,
    });
    return chain;
  };
  const channel: any = { on: () => channel, subscribe: () => channel, unsubscribe: () => {} };
  return {
    supabase: {
      from: (table: string) => makeChain(table),
      rpc: () => makeChain("rpc"),
      channel: () => channel,
      removeChannel: () => {},
      functions: { invoke: async () => ({ data: { success: true, users: [], cafes: [] }, error: null }) },
      auth: {
        getUser: async () => ({ data: { user: { id: "admin" } }, error: null }),
        getSession: async () => ({ data: { session: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    },
  };
});

vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: h.toast }), toast: h.toast }));

import AdminDashboard from "@/pages/AdminDashboard";

const order = {
  id: "11111111-1111-4111-8111-111111111111", user_id: null, company_id: null, delivery_date: "2026-12-10",
  total_kg: 2, total_price: 50, status: "received", sellsy_id: null, sellsy_invoice_id: null,
  created_at: "2026-12-01T10:00:00Z", is_roasted: false, is_packed: false, is_labeled: false,
  invoicing_status: null, last_invoice_sync: null, notes: null, client_name: "Café Test",
  discount_percent: 0, pricing_rules: null, client_snapshot: null, order_items: [], companies: null,
};

function renderAt(section: string) {
  sessionStorage.setItem("pr_admin_section", section);
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AdminDashboard onLogout={() => {}} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function headerRefreshButtons() {
  return screen.queryAllByRole("button", { name: "Actualiser" })
    .filter((b) => b.closest(".sticky") !== null);
}

beforeEach(() => {
  h.calls = {};
  h.toast.mockClear();
  h.respond = () => ({ data: [], error: null });
});

describe("sectionRefresh helpers", () => {
  it("stock refresh includes the stock history", () => {
    expect(stockKeys).toContain("stock-history");
    expect(stockKeys).toEqual(expect.arrayContaining(["stock", "roasting-inputs", "roasting-lines"]));
  });
  it("silentResult is false for an error and true for none", () => {
    expect(silentResult(new Error("x"))).toBe(false);
    expect(silentResult({ message: "x" })).toBe(false);
    expect(silentResult(null)).toBe(true);
    expect(silentResult(undefined)).toBe(true);
  });
});

describe("Actualiser in the admin header", () => {
  it("mobile header has one Actualiser in Commandes", async () => {
    renderAt("orders");
    await act(async () => {});
    expect(headerRefreshButtons()).toHaveLength(1);
  });

  it.each(["invoicing", "clients", "products", "stock", "pricing", "delivery", "team", "roaster", "packaging", "revenue"])(
    "mobile header has Actualiser in %s",
    async (section) => {
      renderAt(section);
      await act(async () => {});
      expect(headerRefreshButtons()).toHaveLength(1);
    },
  );

  it("Profil has no Actualiser", async () => {
    renderAt("profile");
    await act(async () => {});
    expect(screen.queryAllByRole("button", { name: "Actualiser" })).toHaveLength(0);
  });

  it("a silent orders refresh keeps the list on screen and reports the failure", async () => {
    h.respond = (table, n) =>
      table === "orders"
        ? n === 1 ? { data: [order], error: null } : { data: null, error: { message: "network down" } }
        : { data: [], error: null };
    renderAt("orders");
    await act(async () => {});
    expect(screen.getAllByText("Café Test").length).toBeGreaterThan(0);
    await act(async () => { fireEvent.click(headerRefreshButtons()[0]); });
    await act(async () => {});
    expect(screen.getAllByText("Café Test").length).toBeGreaterThan(0);
    expect(screen.queryByText("Chargement des commandes…")).toBeNull();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Échec de l'actualisation" }));
  });

  it("Équipe shows a single Actualiser besides the phone header", async () => {
    renderAt("team");
    await act(async () => {});
    const outsideHeader = screen.queryAllByRole("button", { name: /Actualiser/ }).filter((b) => b.closest(".sticky") === null);
    expect(outsideHeader).toHaveLength(1);
  });

  it("a failed Stock refresh reports the failure", async () => {
    h.respond = (_t, n) => (n === 1 ? { data: [], error: null } : { data: null, error: { message: "network down" } });
    renderAt("stock");
    await act(async () => {});
    await act(async () => { fireEvent.click(headerRefreshButtons()[0]); });
    await act(async () => {});
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Échec de l'actualisation" }));
  });

  it("a refresh still running in Commandes does not spin in the next section", async () => {
    h.respond = (table, n) =>
      table === "orders" && n === 2 ? (new Promise(() => {}) as never) : { data: [], error: null };
    renderAt("orders");
    await act(async () => {});
    await act(async () => { fireEvent.click(headerRefreshButtons()[0]); });
    expect((headerRefreshButtons()[0] as HTMLButtonElement).disabled).toBe(true);
    const clientsNav = [...document.querySelectorAll("aside button")].find((b) => b.textContent?.trim().startsWith("Clients")) as HTMLElement;
    await act(async () => { fireEvent.click(clientsNav); });
    expect((headerRefreshButtons()[0] as HTMLButtonElement).disabled).toBe(false);
  });
});
