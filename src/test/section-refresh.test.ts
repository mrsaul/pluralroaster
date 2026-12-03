import { describe, it, expect, vi } from "vitest";
import { sectionRefreshTargets, runRefresh, type RefreshTarget } from "@/lib/sectionRefresh";

describe("sectionRefreshTargets", () => {
  it.each([
    ["orders", ["orders", "clients"]],
    ["roaster", ["orders", "clients"]],
    ["packaging", ["orders", "clients"]],
    ["invoicing", ["orders", "clients"]],
    ["revenue", ["orders", "clients"]],
    ["clients", ["clients"]],
    ["products", ["products"]],
    ["stock", ["stock"]],
    ["pricing", ["tiers"]],
    ["delivery", ["delivery"]],
    ["team", ["team"]],
  ])("%s reloads %j", (section, targets) => {
    expect(sectionRefreshTargets(section)).toEqual(targets);
  });

  it("profile has no refresh", () => {
    expect(sectionRefreshTargets("profile")).toBeNull();
  });

  it("unknown section has no refresh", () => {
    expect(sectionRefreshTargets("nope")).toBeNull();
  });
});

function runners(over: Partial<Record<RefreshTarget, () => Promise<boolean>>> = {}) {
  const ok = () => vi.fn(async () => true);
  return {
    orders: ok(), clients: ok(), products: ok(), stock: ok(), tiers: ok(), delivery: ok(), team: ok(),
    ...over,
  } as Record<RefreshTarget, ReturnType<typeof vi.fn>>;
}

describe("runRefresh", () => {
  it("calls exactly the targets", async () => {
    const run = runners();
    expect(await runRefresh(["orders", "clients"], run)).toBe(true);
    expect(run.orders).toHaveBeenCalledTimes(1);
    expect(run.clients).toHaveBeenCalledTimes(1);
    expect(run.products).not.toHaveBeenCalled();
    expect(run.stock).not.toHaveBeenCalled();
  });

  it("returns false when any target returns false", async () => {
    const run = runners({ clients: vi.fn(async () => false) });
    expect(await runRefresh(["orders", "clients"], run)).toBe(false);
  });

  it("returns false when a target throws", async () => {
    const run = runners({ orders: vi.fn(async () => { throw new Error("x"); }) });
    expect(await runRefresh(["orders", "clients"], run)).toBe(false);
  });
});
