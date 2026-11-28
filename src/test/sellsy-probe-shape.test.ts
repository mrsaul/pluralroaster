import { describe, it, expect } from "vitest";
import { describeShape } from "../../supabase/functions/_shared/sellsy-probe";

const fixture = {
  data: [
    {
      id: 9911,
      status: "active",
      related: { id: 208, name: "Fake Cafe Jean Dupont", type: "company" },
      bank: { iban: "FR7612345678901234567890123", state: "validated" },
      email: "jean.dupont@fake-example.test",
      created: "2020-01-02T03:04:05+01:00",
    },
    {
      id: 9912,
      status: "pending_customer_approval",
      related: { id: 209, name: "Autre Societe", type: "company" },
      bank: { iban: "FR7600000000000000000000000", state: "validated" },
      email: "autre@fake-example.test",
    },
  ],
  pagination: { limit: 100, count: 2, total: 2 },
};

describe("describeShape", () => {
  it("returns key names, counts and status values", () => {
    const r = describeShape(fixture);
    expect(r.count).toBe(2);
    expect(r.fields).toEqual(expect.arrayContaining(["id", "status", "related", "bank", "email", "created"]));
    expect(r.nested_fields.related).toEqual(expect.arrayContaining(["id", "name", "type"]));
    expect(r.nested_fields.bank).toEqual(expect.arrayContaining(["iban", "state"]));
    expect(r.status_values).toEqual({
      active: 1,
      pending_customer_approval: 1,
      validated: 2,
    });
  });

  it("never leaks names, emails, IBANs, ids or dates", () => {
    const out = JSON.stringify(describeShape(fixture));
    for (const secret of ["Jean", "Dupont", "Fake Cafe", "Autre", "fake-example", "FR76", "9911", "2020-01-02", "company"]) {
      expect(out).not.toContain(secret);
    }
  });

  it("handles non-collection payloads", () => {
    expect(describeShape(null)).toEqual({ fields: [], nested_fields: {}, status_values: {}, count: 0 });
    expect(describeShape({ raw_text_length: 5 }).count).toBe(0);
    expect(describeShape([{ status: "x" }]).count).toBe(1);
  });

  it("ignores address-like parents and loose status-ish keys", () => {
    const out = describeShape({ data: [{ status: "ok", address: { state: "Ile de France" }, billing_address: { state: "Paris" }, statusNote: "free text", mandate_status: "active", legalState: "SAS" }] });
    expect(JSON.stringify(out)).not.toContain("Ile de France");
    expect(JSON.stringify(out)).not.toContain("Paris");
    expect(JSON.stringify(out)).not.toContain("free text");
    expect(out.status_values).toEqual({ ok: 1, active: 1, SAS: 1 });
  });
});
