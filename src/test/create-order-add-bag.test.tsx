import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";

vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string) => {
    const result = () =>
      table === "product_variants"
        ? { data: [{ id: "v250", product_id: "p-mama", size_label: "250g", size_kg: 0.25, price: 9.5 }], error: null }
        : table === "companies"
          ? { data: { pricing_tiers: null }, error: null }
          : { data: [], error: null };
    const c: any = new Proxy({}, {
      get: (_t, prop) => {
        if (prop === "then") return (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve);
        return () => c;
      },
    });
    return c;
  };
  return {
    supabase: {
      from: (table: string) => chain(table),
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "admin-1" } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
    },
  };
});

import { CreateOrderDialog, type SimpleClient, type SimpleProduct } from "@/components/CreateOrderDialog";

const client = { company_id: "c1", user_id: "u1", company_name: "SAUL TEST", contact_name: null, email: null, custom_company_name: null, client_data_mode: "sellsy", pricing_tier_id: null, free_delivery: false } as SimpleClient;
const mama = { id: "p-mama", name: "Colombie - Mama Sierra", custom_name: null, sku: "010", price_per_kg: 31.7, custom_price_per_kg: null, data_source_mode: "sellsy", is_active: true, kind: "coffee", vat_rate: 5.5 } as SimpleProduct;

beforeAll(() => {
  // Radix Select needs these in jsdom
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const ADD = "+ Ajouter un produit…";

async function pickFromAddBox(label: string) {
  const trigger = screen.getAllByRole("combobox").find((b) => b.textContent?.includes(ADD) || b.textContent?.includes("Mama Sierra"))!;
  await act(async () => { fireEvent.keyDown(trigger, { key: "Enter" }); });
  const listbox = await screen.findByRole("listbox");
  await act(async () => { fireEvent.click(within(listbox).getByText(label)); });
}

describe("Nouvelle commande: same coffee in bulk and in 250 g bags", () => {
  beforeEach(() => localStorage.clear());

  it("adding a coffee resets the add box to its placeholder", async () => {
    render(<CreateOrderDialog open onOpenChange={vi.fn()} clients={[client]} products={[mama]} onCreated={vi.fn()} />);
    await act(async () => {});
    await pickFromAddBox("Colombie - Mama Sierra");
    expect(screen.getAllByRole("combobox").some((b) => b.textContent?.includes(ADD))).toBe(true);
  });

  it("choosing the same coffee again adds its 250 g bag as a second line", async () => {
    render(<CreateOrderDialog open onOpenChange={vi.fn()} clients={[client]} products={[mama]} onCreated={vi.fn()} />);
    await act(async () => {});
    await pickFromAddBox("Colombie - Mama Sierra");
    await pickFromAddBox("Colombie - Mama Sierra");
    const sizes = screen.getAllByRole("combobox").map((b) => b.textContent ?? "");
    expect(sizes.some((t) => t.includes("Au kg (vrac)"))).toBe(true);
    expect(sizes.some((t) => t.includes("Sachet 250g"))).toBe(true);
  });

  it("typing a letter on the add box adds only one line", async () => {
    render(<CreateOrderDialog open onOpenChange={vi.fn()} clients={[client]} products={[mama]} onCreated={vi.fn()} />);
    await act(async () => {});
    const trigger = screen.getAllByRole("combobox").find((b) => b.textContent?.includes(ADD))!;
    trigger.focus();
    await act(async () => { fireEvent.keyDown(trigger, { key: "C" }); });
    await act(async () => { fireEvent.keyDown(trigger, { key: "C" }); });
    const lines = screen.getAllByRole("combobox").filter((b) => /Au kg|Sachet/.test(b.textContent ?? ""));
    expect(lines).toHaveLength(1);
  });
});
