// Mandate state resolution + email copy for the new-order notification.
// No static import of sellsy-client.ts (Deno-only); only types and pure helpers here.
import { mandateAlertDetail, type MandateState } from "./mandate-state.ts";
import { buildMandateRows, type MandateRow } from "./sellsy-mandates.ts";

type Reason = "unlinked" | "unchecked" | null;

export async function resolveOrderMandateState(opts: {
  stored: MandateRow | null;
  exempt: boolean;
  sellsyId: string | null;
  fetchLive: () => Promise<unknown[]>;
  timeoutMs: number;
  companyId?: string;
  now?: string;
}): Promise<{ state: MandateState; reason: Reason; fresh: MandateRow | null }> {
  if (opts.exempt) return { state: "signed", reason: null, fresh: null };
  if (!opts.sellsyId) return { state: "unknown", reason: "unlinked", fresh: null };

  const fallback = (): { state: MandateState; reason: Reason; fresh: null } =>
    opts.stored
      ? { state: opts.stored.state, reason: opts.stored.reason, fresh: null }
      : { state: "unknown", reason: "unchecked", fresh: null };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("mandate live check timed out")), opts.timeoutMs);
    });
    const mandates = await Promise.race([opts.fetchLive(), timeout]);
    const companyId = opts.companyId ?? opts.stored?.company_id ?? "";
    const fresh = buildMandateRows(
      [{ companyId, sellsyId: opts.sellsyId }],
      mandates,
      opts.now ?? new Date().toISOString(),
    )[0];
    return { state: fresh.state, reason: fresh.reason, fresh };
  } catch {
    return fallback();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function mandateEmailParts(
  state: MandateState,
  reason: Reason,
): { adminLine: string | null; subjectSuffix: string; pushSuffix: string; clientLine: string | null } {
  const detail = mandateAlertDetail(state, reason ?? undefined);
  if (detail === null) return { adminLine: null, subjectSuffix: "", pushSuffix: "", clientLine: null };
  const showClient = state === "missing" || state === "pending";
  return {
    adminLine: `⚠ Mandat de prélèvement non signé — ${detail}`,
    subjectSuffix: " — ⚠ mandat non signé",
    pushSuffix: " · ⚠ Mandat non signé",
    clientLine: showClient
      ? "Rappel : votre mandat de prélèvement SEPA n'est pas encore signé. Il est obligatoire pour régler vos factures."
      : null,
  };
}

/** supabase-js does not throw on query errors: turn any read error into a throw so callers fall back to no alert. */
export function assertMandateReads(...results: { error: { message: string } | null }[]): void {
  for (const r of results) {
    if (r.error) throw new Error(r.error.message);
  }
}
