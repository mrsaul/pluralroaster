import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { OrderDeleteConfirm } from "@/components/orders/OrderDeleteConfirm";

const order = {
  id: "abcdef12-3456-4789-8abc-def012345678",
  client_name: "Café X",
  total_price: 340,
  sellsy_invoice_id: null as string | null,
};

function setup(over: Partial<Parameters<typeof OrderDeleteConfirm>[0]> = {}) {
  const props = {
    order,
    mobile: true,
    deleting: false,
    onCancel: vi.fn(),
    onConfirm: vi.fn(),
    ...over,
  };
  render(<OrderDeleteConfirm {...props} />);
  return props;
}

describe.each([true, false])("OrderDeleteConfirm (mobile=%s)", (mobile) => {
  it("shows id, client and total", () => {
    setup({ mobile });
    expect(screen.getByText("Supprimer la commande ?")).toBeTruthy();
    expect(screen.getByText("#ABCDEF12 · Café X · €340.00")).toBeTruthy();
    expect(screen.getByText("Cette action est irréversible.")).toBeTruthy();
  });

  it("shows the Sellsy line only with an invoice", () => {
    setup({ mobile, order: { ...order, sellsy_invoice_id: "123" } });
    expect(screen.getByText("⚠ Sa facture reste dans Sellsy.")).toBeTruthy();
  });

  it("hides the Sellsy line without an invoice", () => {
    setup({ mobile });
    expect(screen.queryByText("⚠ Sa facture reste dans Sellsy.")).toBeNull();
  });

  it("falls back to 'ce client' without a client name", () => {
    setup({ mobile, order: { ...order, client_name: null } });
    expect(screen.getByText("#ABCDEF12 · ce client · €340.00")).toBeTruthy();
  });

  it("confirm and cancel call back", () => {
    const props = setup({ mobile });
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("locked while deleting", () => {
    const props = setup({ mobile, deleting: true });
    const confirm = screen.getByRole("button", { name: "Suppression…" }) as HTMLButtonElement;
    const cancel = screen.getByRole("button", { name: "Annuler" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(props.onCancel).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it("renders nothing without an order", () => {
    setup({ mobile, order: null });
    expect(screen.queryByText("Supprimer la commande ?")).toBeNull();
  });
});
