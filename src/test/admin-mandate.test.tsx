import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import type { AppClient } from "@/components/AdminClientDetail";

const h = vi.hoisted(() => ({
  checkMandateNow: vi.fn(),
  setMandateExempt: vi.fn(),
  rows: {} as Record<string, unknown>,
}));

vi.mock("@/services/mandate", () => ({
  checkMandateNow: h.checkMandateNow,
  setMandateExempt: h.setMandateExempt,
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string) => {
    const result = { data: h.rows[table] ?? [], error: null };
    const c: any = new Proxy(
      {},
      {
        get: (_t, prop) => {
          if (prop === "then") return (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
          if (prop === "maybeSingle")
            return () => Promise.resolve({ data: Array.isArray(result.data) ? null : result.data, error: null });
          return () => c;
        },
      },
    );
    return c;
  };
  return {
    supabase: {
      from: (table: string) => chain(table),
      functions: { invoke: vi.fn() },
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
        getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
        onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      },
    },
  };
});

import { AdminClientsSection } from "@/components/AdminClientsSection";
import { AdminClientDetail } from "@/components/AdminClientDetail";
import { MandateBadge } from "@/components/MandateBadge";
import { isMandateFlagged, mandateBadgeLabel, formatCheckedAgo, orderMandateClient } from "@/lib/mandateAdmin";
import { companyRowToAppClient } from "@/lib/adminClients";

function client(overrides: Partial<AppClient> = {}): AppClient {
  return {
    id: "c1", user_id: "u1", company_name: "AMULETTE", contact_name: "Camille", email: null, phone: null,
    delivery_address: null, pricing_tier: null, pricing_tier_id: null, free_delivery: false,
    sellsy_client_id: "208", onboarding_status: "completed", client_data_mode: "sellsy",
    custom_company_name: null, custom_contact_name: null, custom_email: null, custom_phone: null,
    custom_delivery_address: null, custom_pricing_tier: null, last_synced_at: null,
    created_at: "2026-06-01T10:00:00Z", updated_at: "2026-06-01T10:00:00Z",
    mandate_state: "signed", mandate_exempt: false,
    ...overrides,
  };
}

describe("mandate helpers", () => {
  it("flags missing, pending, unknown (and absent) but not signed or exempt", () => {
    expect(isMandateFlagged({ mandate_state: "missing", mandate_exempt: false })).toBe(true);
    expect(isMandateFlagged({ mandate_state: "pending", mandate_exempt: false })).toBe(true);
    expect(isMandateFlagged({ mandate_state: "unknown", mandate_exempt: false })).toBe(true);
    expect(isMandateFlagged({ mandate_state: null, mandate_exempt: false })).toBe(true);
    expect(isMandateFlagged({ mandate_state: "signed", mandate_exempt: false })).toBe(false);
    expect(isMandateFlagged({ mandate_state: "missing", mandate_exempt: true })).toBe(false);
  });
  it("labels per state", () => {
    expect(mandateBadgeLabel("missing", false)).toBe("Mandat non signé");
    expect(mandateBadgeLabel("pending", false)).toBe("Mandat en attente");
    expect(mandateBadgeLabel("unknown", false)).toBe("Mandat inconnu");
    expect(mandateBadgeLabel("signed", false)).toBeNull();
    expect(mandateBadgeLabel("missing", true)).toBeNull();
  });
  it("formats the check age", () => {
    const now = new Date("2026-11-28T12:00:00Z");
    expect(formatCheckedAgo(null, now)).toBe("jamais vérifié");
    expect(formatCheckedAgo("2026-11-28T11:55:30Z", now)).toBe("vérifié il y a 4 min");
    expect(formatCheckedAgo("2026-11-28T11:59:59Z", now)).toBe("vérifié il y a 0 min");
    expect(formatCheckedAgo("2026-11-28T10:30:00Z", now)).toBe("vérifié il y a 1 h");
  });
  it("finds an order's client by company only", () => {
    const byId = new Map([["c1", { id: "c1" }]]);
    expect(orderMandateClient({ company_id: "c1" }, byId)).toEqual({ id: "c1" });
    expect(orderMandateClient({ company_id: null }, byId)).toBeUndefined();
    expect(orderMandateClient({ company_id: "zz" }, byId)).toBeUndefined();
  });
  it("maps the embedded mandate (object or one-element array) and exempt flag", () => {
    const base = { id: "c1", name: "X", created_at: "", updated_at: "" };
    const m = { state: "pending", reason: null, checked_at: "2026-11-28T10:00:00Z", sellsy_status: "soumis", last_error: null };
    for (const embed of [m, [m]]) {
      const c = companyRowToAppClient({ ...base, mandate_exempt: true, company_mandates: embed });
      expect(c.mandate_state).toBe("pending");
      expect(c.mandate_sellsy_status).toBe("soumis");
      expect(c.mandate_checked_at).toBe("2026-11-28T10:00:00Z");
      expect(c.mandate_exempt).toBe(true);
    }
    expect(companyRowToAppClient({ ...base, company_mandates: [] }).mandate_state).toBe("unknown");
  });
});

describe("MandateBadge", () => {
  it("renders the label for flagged states and nothing otherwise", () => {
    const { container, rerender } = render(<MandateBadge state="pending" exempt={false} />);
    expect(screen.getByText("Mandat en attente")).toBeInTheDocument();
    rerender(<MandateBadge state="signed" exempt={false} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<MandateBadge state="missing" exempt />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Clients filter chip", () => {
  const clients = [
    client({ id: "a", company_name: "MISSING CO", mandate_state: "missing" }),
    client({ id: "b", company_name: "PENDING CO", mandate_state: "pending" }),
    client({ id: "c", company_name: "UNKNOWN CO", mandate_state: "unknown" }),
    client({ id: "d", company_name: "SIGNED CO", mandate_state: "signed" }),
    client({ id: "e", company_name: "EXEMPT CO", mandate_state: "missing", mandate_exempt: true }),
  ];
  it("shows only flagged clients when on, with filtered/total count", () => {
    render(<AdminClientsSection clients={clients} loading={false} error={null} onSelectClient={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Clients" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Mandat non signé" }));
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    const text = items.map((i) => i.textContent).join("|");
    expect(text).toContain("MISSING CO");
    expect(text).toContain("PENDING CO");
    expect(text).toContain("UNKNOWN CO");
    expect(text).not.toContain("SIGNED CO");
    expect(text).not.toContain("EXEMPT CO");
    expect(screen.getByText("Clients (3 / 5)")).toBeInTheDocument();
  });
});

describe("Client detail mandate section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.rows = { contacts: [], pricing_tiers: [], orders: [], mandate_sync_runs: { ok: false } };
  });

  it("shows age, checks now, toggles exempt and reports a failed sync", async () => {
    const checkedAt = new Date(Date.now() - 5 * 60_000 - 5000).toISOString();
    h.checkMandateNow.mockResolvedValue({ state: "signed", reason: null, checked_at: new Date().toISOString(), sellsy_status: "actif" });
    h.setMandateExempt.mockResolvedValue(undefined);
    render(
      <AdminClientDetail
        client={client({ mandate_state: "missing", mandate_checked_at: checkedAt, mandate_sellsy_status: "echec" })}
        open
        onOpenChange={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByText(/vérifié il y a 5 min/)).toBeInTheDocument();
    expect(screen.getByText("echec")).toBeInTheDocument();
    expect(await screen.findByText("Dernière vérification échouée")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vérifier maintenant" }));
    await waitFor(() => expect(h.checkMandateNow).toHaveBeenCalledWith("c1"));
    expect(await screen.findByText("Mandat signé")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Dispensé de mandat" }));
    await waitFor(() => expect(h.setMandateExempt).toHaveBeenCalledWith("c1", true));
  });

  it("reverts the switch when the update fails", async () => {
    h.setMandateExempt.mockRejectedValue(new Error("rls"));
    render(<AdminClientDetail client={client({ mandate_state: "missing" })} open onOpenChange={vi.fn()} onSaved={vi.fn()} />);
    const sw = screen.getByRole("switch", { name: "Dispensé de mandat" });
    fireEvent.click(sw);
    await waitFor(() => expect(h.setMandateExempt).toHaveBeenCalled());
    await waitFor(() => expect(sw).toHaveAttribute("aria-checked", "false"));
  });
});
