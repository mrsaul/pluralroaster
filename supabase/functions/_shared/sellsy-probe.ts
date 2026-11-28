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
