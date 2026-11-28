// Privacy-safe shape description for Sellsy payloads. No imports (vitest + Deno).
// Returns only key names, counts and values of status-like keys.

export type Shape = {
  fields: string[];
  nested_fields: Record<string, string[]>;
  status_values: Record<string, number>;
  count: number;
};

const STATUS_KEY = /^(.*_)?(status|state)$/i;
const STATUS_KEY_CAMEL = /^[a-z]+(Status|State)$/;
const ADDRESS_PARENT = /address|billing|delivery|location/i;
const isStatusKey = (k: string) => STATUS_KEY.test(k) || STATUS_KEY_CAMEL.test(k);
const SAFE_STATUS_VALUE = /^[A-Za-z0-9_\- ]{1,40}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function extractItems(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (isRecord(json)) {
    if (Array.isArray(json.data)) return json.data;
    if (Array.isArray(json.items)) return json.items;
    if (Array.isArray(json.result)) return json.result;
  }
  return [];
}

export function describeShape(json: unknown): Shape {
  const items = extractItems(json);
  const fields = new Set<string>();
  const nested = new Map<string, Set<string>>();
  const statusValues: Record<string, number> = {};

  const countStatus = (key: string, value: unknown) => {
    if (isStatusKey(key) && typeof value === "string" && SAFE_STATUS_VALUE.test(value)) {
      statusValues[value] = (statusValues[value] ?? 0) + 1;
    }
  };

  for (const item of items) {
    if (!isRecord(item)) continue;
    for (const [key, value] of Object.entries(item)) {
      fields.add(key);
      countStatus(key, value);
      if (isRecord(value)) {
        const set = nested.get(key) ?? new Set<string>();
        for (const [k2, v2] of Object.entries(value)) {
          set.add(k2);
          if (!ADDRESS_PARENT.test(key)) countStatus(k2, v2);
        }
        nested.set(key, set);
      }
    }
  }

  return {
    fields: [...fields].sort(),
    nested_fields: Object.fromEntries([...nested].map(([k, s]) => [k, [...s].sort()])),
    status_values: statusValues,
    count: items.length,
  };
}

/** Unique, sorted hostnames of http(s) URLs in a text. Never returns paths, queries or text. */
export function linkHosts(content: string): string[] {
  const hosts = new Set<string>();
  for (const m of String(content ?? "").matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) {
    try {
      hosts.add(new URL(m[0]).hostname.toLowerCase());
    } catch { /* ignore malformed */ }
  }
  return [...hosts].sort();
}

const TYPE_VALUE = /^[a-z_]{1,30}$/;

/**
 * Shape of the `related` field over mandate items. `firstCompanyId` is for internal
 * use only (to build a follow-up filter) and must never be returned to callers.
 */
export function describeRelated(json: unknown): {
  related_shape: { kind: string; item_keys?: string[]; type_counts?: Record<string, number> };
  firstCompanyId: number | null;
} {
  const items = extractItems(json);
  const keys = new Set<string>();
  const types: Record<string, number> = {};
  let firstCompanyId: number | null = null;
  let kind: string | null = null;
  for (const item of items) {
    if (!isRecord(item) || !("related" in item)) continue;
    const rel = item.related;
    if (!Array.isArray(rel)) {
      kind = kind ?? (rel === null ? "null" : typeof rel);
      continue;
    }
    kind = "array";
    for (const r of rel) {
      if (!isRecord(r)) continue;
      for (const k of Object.keys(r)) keys.add(k);
      if (typeof r.type === "string" && TYPE_VALUE.test(r.type)) {
        types[r.type] = (types[r.type] ?? 0) + 1;
        if (r.type === "company" && typeof r.id === "number" && firstCompanyId === null) firstCompanyId = r.id;
      }
    }
  }
  if (kind !== "array") return { related_shape: { kind: kind ?? "absent" }, firstCompanyId: null };
  return { related_shape: { kind, item_keys: [...keys].sort(), type_counts: types }, firstCompanyId };
}

const SAFE_MESSAGE = /^[A-Za-z0-9 .,:;'"_\-()\/\[\]]{1,200}$/;

/** Error text from a Sellsy error body, only if it looks like a short generic message. */
export function safeErrorMessage(json: unknown): string {
  let msg: unknown;
  if (isRecord(json)) {
    const err = json.error;
    msg = (isRecord(err) ? err.message : undefined) ?? json.message ?? (typeof err === "string" ? err : undefined);
  }
  return typeof msg === "string" && !msg.includes("@") && SAFE_MESSAGE.test(msg) ? msg : "[redacted]";
}
