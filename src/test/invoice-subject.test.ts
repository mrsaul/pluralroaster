import { describe, it, expect } from "vitest";
import { buildInvoiceSubject, INVOICE_SUBJECT_LAYOUT } from "@/lib/invoiceSubject";

const id = "c673b6a5-1111-4222-8333-444455556666";

describe("buildInvoiceSubject", () => {
  it("two lines with Paris date and number", () => {
    expect(buildInvoiceSubject({ id, created_at: "2026-12-01T09:00:00Z" }, "two-lines")).toBe(
      "Commande du 1er décembre 2026 · N° #C673B6A5\nPassée sur l'app PluralPro — cette facture correspond à votre commande.",
    );
  });

  it("one line", () => {
    expect(buildInvoiceSubject({ id, created_at: "2026-12-01T09:00:00Z" }, "one-line")).toBe(
      "Commande du 1er décembre 2026 · N° #C673B6A5 — passée sur l'app PluralPro",
    );
  });

  it("late evening uses Paris date", () => {
    expect(buildInvoiceSubject({ id, created_at: "2026-11-30T23:30:00Z" }, "one-line")).toContain("Commande du 1er décembre 2026");
  });

  it("summer time", () => {
    expect(buildInvoiceSubject({ id, created_at: "2026-07-14T22:30:00Z" }, "one-line")).toContain("15 juillet 2026");
  });

  it("missing or bad date falls back", () => {
    expect(buildInvoiceSubject({ id, created_at: null }, "two-lines")).toBe("Commande #C673B6A5");
    expect(buildInvoiceSubject({ id, created_at: "nope" }, "two-lines")).toBe("Commande #C673B6A5");
  });

  it("other days have no ordinal", () => {
    expect(buildInvoiceSubject({ id, created_at: "2026-12-11T09:00:00Z" }, "one-line")).toContain("Commande du 11 décembre 2026");
    expect(buildInvoiceSubject({ id, created_at: "2026-12-21T09:00:00Z" }, "one-line")).toContain("Commande du 21 décembre 2026");
  });

  it("the live layout is two lines", () => {
    expect(INVOICE_SUBJECT_LAYOUT).toBe("two-lines");
  });
});
