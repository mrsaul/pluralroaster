// Shared SEPA mandate rules. No imports: loaded by both Deno edge functions and Vite/vitest.

export type MandateState = "signed" | "pending" | "missing" | "unknown";

// Keyed by normalized status (lowercase, no accents, spaces/hyphens -> "_").
// Add newly observed Sellsy codes here only.
const STATUS_MAP: Record<string, MandateState> = {
  actif: "signed",
  active: "signed",

  soumis: "pending",
  submitted: "pending",
  en_cours_de_soumission: "pending",
  pending_submission: "pending",
  en_attente_de_confirmation_client: "pending",
  pending_customer_approval: "pending",

  echec: "missing",
  failed: "missing",
  annule: "missing",
  cancelled: "missing",
  expire: "missing",
  expired: "missing",
};

function normalizeKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, "_");
}

/** Unrecognised statuses map to "unknown" (never "missing") to avoid false alerts. */
export function normalizeSellsyStatus(raw: string | null | undefined): MandateState {
  if (!raw) return "unknown";
  const key = normalizeKey(raw);
  return Object.prototype.hasOwnProperty.call(STATUS_MAP, key) ? STATUS_MAP[key] : "unknown";
}

const RANK: Record<MandateState, number> = { signed: 3, pending: 2, missing: 1, unknown: 0 };

export function bestMandateState(states: MandateState[]): MandateState {
  if (states.length === 0) return "missing";
  return states.reduce((best, s) => (RANK[s] > RANK[best] ? s : best));
}

export function mandateCountsAsSigned(state: MandateState, exempt: boolean): boolean {
  return exempt || state === "signed";
}

export function mandateAlertDetail(
  state: MandateState,
  reason?: "unlinked" | "unchecked",
): string | null {
  switch (state) {
    case "signed":
      return null;
    case "missing":
      return "aucun mandat";
    case "pending":
      return "en attente de confirmation";
    default:
      return reason === "unlinked" ? "client non lié à Sellsy" : "statut non vérifié";
  }
}

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}•••${email.slice(at)}`;
}
