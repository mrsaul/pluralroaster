import { describe, it, expect } from "vitest";
import { invoiceIdFromCreateResult, orderInvoiceId } from "@/lib/sellsyInvoiceId";

describe("invoiceIdFromCreateResult", () => {
  it("reads invoice_id, the field sellsy-sync create-invoice returns", () => {
    expect(invoiceIdFromCreateResult({ success: true, invoice_id: "411" })).toBe("411");
  });
  it("also reads the already-exists answer", () => {
    expect(invoiceIdFromCreateResult({ success: true, invoice_id: "388", already_exists: true })).toBe("388");
  });
  it("keeps a legacy sellsy_id answer", () => {
    expect(invoiceIdFromCreateResult({ success: true, sellsy_id: "77" })).toBe("77");
  });
  it("is null when there is no id", () => {
    expect(invoiceIdFromCreateResult({ success: true })).toBeNull();
    expect(invoiceIdFromCreateResult({ success: true, invoice_id: "" })).toBeNull();
    expect(invoiceIdFromCreateResult(null)).toBeNull();
  });
});

describe("orderInvoiceId", () => {
  it("prefers the invoice id stored by the server", () => {
    expect(orderInvoiceId({ sellsy_invoice_id: "411", sellsy_id: null })).toBe("411");
  });
  it("falls back to sellsy_id", () => {
    expect(orderInvoiceId({ sellsy_invoice_id: null, sellsy_id: "77" })).toBe("77");
  });
  it("is null when the order is not in Sellsy", () => {
    expect(orderInvoiceId({ sellsy_invoice_id: null, sellsy_id: null })).toBeNull();
  });
});
