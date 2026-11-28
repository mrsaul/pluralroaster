// Sellsy SEPA mandate sync logic. Pure helpers plus fetchers that take a required, injectable
// fetcher (callers pass sellsyFetch; tests pass a mock so they never import the Deno-only client).
import { bestMandateState, normalizeSellsyStatus, type MandateState } from "./mandate-state.ts";

export type CompanyLink = { companyId: string; sellsyId: string | null };
export type MandateRow = {
  company_id: string;
  state: MandateState;
  reason: "unlinked" | "unchecked" | null;
  sellsy_status: string | null;
  sellsy_mandate_id: string | null;
  checked_at: string;
};
export type SellsyFetcher = (
  path: string,
  token: string,
  init?: RequestInit & { timeoutMs?: number },
) => Promise<{ status: number; ok: boolean; json: unknown }>;

const PAGE_SIZE = 100;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function extractMandateCompanyId(m: unknown): string | null {
  if (!isRecord(m) || !Array.isArray(m.related)) return null;
  for (const item of m.related) {
    if (isRecord(item) && item.type === "company" && (typeof item.id === "number" || typeof item.id === "string")) {
      return String(item.id);
    }
  }
  return null;
}

export function extractMandateStatus(m: unknown): string | null {
  return isRecord(m) && typeof m.status === "string" ? m.status : null;
}

function mandateId(m: unknown): string | null {
  return isRecord(m) && (typeof m.id === "number" || typeof m.id === "string") ? String(m.id) : null;
}

export function buildMandateRows(companies: CompanyLink[], mandates: unknown[], now: string): MandateRow[] {
  const bySellsy = new Map<string, unknown[]>();
  for (const m of mandates) {
    const cid = extractMandateCompanyId(m);
    if (cid === null) continue;
    const list = bySellsy.get(cid) ?? [];
    list.push(m);
    bySellsy.set(cid, list);
  }
  return companies.map((c): MandateRow => {
    if (!c.sellsyId) {
      return { company_id: c.companyId, state: "unknown", reason: "unlinked", sellsy_status: null, sellsy_mandate_id: null, checked_at: now };
    }
    const list = bySellsy.get(c.sellsyId) ?? [];
    if (list.length === 0) {
      return { company_id: c.companyId, state: "missing", reason: null, sellsy_status: null, sellsy_mandate_id: null, checked_at: now };
    }
    const states = list.map((m) => normalizeSellsyStatus(extractMandateStatus(m)));
    const best = bestMandateState(states);
    const winner = list[states.indexOf(best)];
    return {
      company_id: c.companyId,
      state: best,
      reason: null,
      sellsy_status: extractMandateStatus(winner),
      sellsy_mandate_id: mandateId(winner),
      checked_at: now,
    };
  });
}

function dataOf(json: unknown): unknown[] {
  if (isRecord(json) && Array.isArray(json.data)) return json.data;
  throw new Error("Sellsy mandate response has no data array");
}

/** Throws when mandates came back but none can be tied to a company (response shape changed). */
export function assertMandatesUsable(mandates: unknown[]): void {
  if (mandates.length > 0 && !mandates.some((m) => extractMandateCompanyId(m) !== null)) {
    throw new Error("Sellsy mandates carry no company reference");
  }
}

export async function fetchCompanyMandates(
  token: string,
  sellsyCompanyId: string,
  timeoutMs: number,
  fetcher: SellsyFetcher,
): Promise<unknown[]> {
  const res = await fetcher("/v2/mandates/search?limit=100", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filters: { related_objects: [{ type: "company", id: Number(sellsyCompanyId) }] } }),
    timeoutMs,
  });
  if (res.status !== 200) throw new Error(`Sellsy mandate search failed [${res.status}]`);
  return dataOf(res.json);
}

export async function fetchAllMandates(token: string, fetcher: SellsyFetcher): Promise<unknown[]> {
  const all: unknown[] = [];
  let reportedTotal: number | null = null;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const res = await fetcher(`/v2/mandates?limit=${PAGE_SIZE}&offset=${offset}`, token);
    if (res.status !== 200) throw new Error(`Sellsy mandate list failed [${res.status}]`);
    const data = dataOf(res.json);
    all.push(...data);
    const total = isRecord(res.json) && isRecord(res.json.pagination) && typeof res.json.pagination.total === "number"
      ? res.json.pagination.total
      : null;
    if (total !== null) reportedTotal = total;
    if (data.length < PAGE_SIZE || (total !== null && offset + data.length >= total)) break;
  }
  if (reportedTotal !== null && reportedTotal > 0 && all.length === 0) {
    throw new Error("Sellsy reported mandates but returned none");
  }
  return all;
}

export type SendResult = { sent: true } | { sent: false; reason: "unsupported" | "error" };
export type LinkResultKind = "sent" | "owner_notified" | "already_requested" | "not_needed";

/**
 * Automatic GoCardless signing email via Sellsy is NOT available this release: the render endpoint
 * returned 400 for every body shape and /v2/email/send is "available upon request only"
 * (see the findings section of docs/superpowers/specs/2026-11-28-sepa-mandate-alert-design.md).
 * Never calls Sellsy. Arguments are kept for the day a send endpoint exists.
 */
export function sendMandateRequest(
  _token: string,
  _sellsyCompanyId: string,
  _mainContactId: string | null,
  _existingPendingMandateId: string | null,
): Promise<SendResult> {
  return Promise.resolve({ sent: false, reason: "unsupported" });
}

export function chooseLinkPath(p: {
  stateSigned: boolean;
  exempt: boolean;
  claimed: boolean;
  mainContact: boolean;
  sendResult: SendResult;
}): LinkResultKind {
  if (p.stateSigned || p.exempt) return "not_needed";
  if (!p.claimed) return "already_requested";
  if (!p.mainContact || !p.sendResult.sent) return "owner_notified";
  return "sent";
}
