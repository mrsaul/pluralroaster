import { describe, it, expect } from "vitest";
import { describeShape, describeRelated, linkHosts, safeErrorMessage } from "../../supabase/functions/_shared/sellsy-probe";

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

describe("linkHosts", () => {
  it("returns hostnames only", () => {
    const hosts = linkHosts('<a href="https://pay.gocardless.com/flow/RE123?token=SECRET">x</a> http://Sellsy.com/a/b secret text');
    expect(hosts).toEqual(["pay.gocardless.com", "sellsy.com"]);
    const out = JSON.stringify(hosts);
    for (const s of ["RE123", "SECRET", "flow", "secret text", "https"]) expect(out).not.toContain(s);
    expect(linkHosts("no links")).toEqual([]);
  });
});

describe("describeRelated", () => {
  it("reports shape without ids", () => {
    const r = describeRelated({ data: [{ related: [{ type: "company", id: 4242 }, { type: "Bad Type!", id: 1 }] }, { related: [{ type: "contact", id: 7 }] }] });
    expect(r.related_shape).toEqual({ kind: "array", item_keys: ["id", "type"], type_counts: { company: 1, contact: 1 } });
    expect(JSON.stringify(r.related_shape)).not.toContain("4242");
    expect(r.firstCompanyId).toBe(4242);
  });
  it("reports typeof for non-arrays", () => {
    expect(describeRelated({ data: [{ related: { id: 1 } }] }).related_shape).toEqual({ kind: "object" });
  });
});

describe("safeErrorMessage", () => {
  it("passes short generic messages", () => {
    expect(safeErrorMessage({ error: { message: "System template requires related object" } })).toBe("System template requires related object");
    expect(safeErrorMessage({ message: "Not found" })).toBe("Not found");
    expect(safeErrorMessage({ error: "Bad request" })).toBe("Bad request");
  });
  it("redacts emails, long text and unknown shapes", () => {
    expect(safeErrorMessage({ message: "contact jean@fake.test invalid" })).toBe("[redacted]");
    expect(safeErrorMessage({ message: "x".repeat(201) })).toBe("[redacted]");
    expect(safeErrorMessage({ message: "bad <b>html</b>" })).toBe("[redacted]");
    expect(safeErrorMessage(null)).toBe("[redacted]");
    expect(safeErrorMessage({ raw_text_length: 3 })).toBe("[redacted]");
  });
});
