import {
  mandateCountsAsSigned,
  type MandateState,
} from "../../supabase/functions/_shared/mandate-state";

export interface MandateFlagInput {
  mandate_state?: MandateState | null;
  mandate_exempt?: boolean | null;
}

/** True when the owner should be alerted: the mandate does not count as signed. */
export function isMandateFlagged(client: MandateFlagInput): boolean {
  return !mandateCountsAsSigned(client.mandate_state ?? "unknown", client.mandate_exempt === true);
}

/** Badge text for a client, or null when nothing should be shown (signed or exempt). */
export function mandateBadgeLabel(state: MandateState | null | undefined, exempt: boolean): string | null {
  if (!mandateCountsAsSigned(state ?? "unknown", exempt)) {
    if (state === "missing") return "Mandat non signé";
    if (state === "pending") return "Mandat en attente";
    return "Mandat inconnu";
  }
  return null;
}

export function formatCheckedAgo(checkedAt: string | null | undefined, now: Date): string {
  if (!checkedAt) return "jamais vérifié";
  const t = Date.parse(checkedAt);
  if (Number.isNaN(t)) return "jamais vérifié";
  const minutes = Math.max(0, Math.floor((now.getTime() - t) / 60000));
  if (minutes >= 60) return `vérifié il y a ${Math.floor(minutes / 60)} h`;
  return `vérifié il y a ${minutes} min`;
}

/** Client whose mandate badge an order shows: looked up by company only, never by user. */
export function orderMandateClient<C>(
  order: { company_id: string | null },
  clientsById: Map<string, C>,
): C | undefined {
  return order.company_id ? clientsById.get(order.company_id) : undefined;
}
