import { describe, it, expect } from "vitest";
import {
  normalizeSellsyStatus,
  bestMandateState,
  mandateCountsAsSigned,
  mandateAlertDetail,
  maskEmail,
} from "../../supabase/functions/_shared/mandate-state";

describe("normalizeSellsyStatus", () => {
  it.each([
    ["Actif", "signed"],
    ["active", "signed"],
    ["ACTIVE", "signed"],
    ["Soumis", "pending"],
    ["submitted", "pending"],
    ["En cours de soumission", "pending"],
    ["pending_submission", "pending"],
    ["En attente de confirmation client", "pending"],
    ["pending_customer_approval", "pending"],
    ["Échec", "missing"],
    ["failed", "missing"],
    ["Annulé", "missing"],
    ["cancelled", "missing"],
    ["Expiré", "missing"],
    ["expired", "missing"],
    ["pending-submission", "pending"],
    ["En  cours de soumission", "pending"],
    ["  Actif  ", "signed"],
    ["constructor", "unknown"],
    ["toString", "unknown"],
    ["weird_new_status", "unknown"],
    ["", "unknown"],
    [null, "unknown"],
    [undefined, "unknown"],
  ])("%s -> %s", (raw, expected) => {
    expect(normalizeSellsyStatus(raw)).toBe(expected);
  });
});

describe("bestMandateState", () => {
  it("picks signed > pending > missing > unknown", () => {
    expect(bestMandateState(["missing", "signed", "pending"])).toBe("signed");
    expect(bestMandateState(["missing", "unknown"])).toBe("unknown");
    expect(bestMandateState(["unknown", "pending"])).toBe("pending");
    expect(bestMandateState(["unknown", "pending", "missing"])).toBe("pending");
  });
  it("empty gives missing", () => {
    expect(bestMandateState([])).toBe("missing");
  });
});

describe("mandateCountsAsSigned", () => {
  it("exempt counts as signed", () => {
    expect(mandateCountsAsSigned("missing", true)).toBe(true);
  });
  it("non-exempt only when signed", () => {
    expect(mandateCountsAsSigned("pending", false)).toBe(false);
    expect(mandateCountsAsSigned("signed", false)).toBe(true);
  });
});

describe("mandateAlertDetail", () => {
  it("returns the French detail per state", () => {
    expect(mandateAlertDetail("signed")).toBeNull();
    expect(mandateAlertDetail("missing")).toBe("aucun mandat");
    expect(mandateAlertDetail("pending")).toBe("en attente de confirmation");
    expect(mandateAlertDetail("unknown", "unlinked")).toBe("client non lié à Sellsy");
    expect(mandateAlertDetail("unknown", "unchecked")).toBe("statut non vérifié");
    expect(mandateAlertDetail("unknown")).toBe("statut non vérifié");
  });
});

describe("maskEmail", () => {
  it("masks the local part", () => {
    expect(maskEmail("juan@pluralcafe.fr")).toBe("j•••@pluralcafe.fr");
  });
  it("returns ••• without an @", () => {
    expect(maskEmail("nope")).toBe("•••");
  });
});
