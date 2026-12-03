import { describe, it, expect, vi, type Mock } from "vitest";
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

type Runner = Mock<() => Promise<boolean>>;

function runners(over: Partial<Record<RefreshTarget, Runner>> = {}): Record<RefreshTarget, Runner> {
  const ok = (): Runner => vi.fn(async () => true);
  return {
    orders: ok(), clients: ok(), products: ok(), stock: ok(), tiers: ok(), delivery: ok(), team: ok(),
    ...over,
  };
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
    const run = runners({ clients: vi.fn(async () => false) as Runner });
    expect(await runRefresh(["orders", "clients"], run)).toBe(false);
  });

  it("returns false when a target throws", async () => {
    const run = runners({ orders: vi.fn(async (): Promise<boolean> => { throw new Error("x"); }) as Runner });
    expect(await runRefresh(["orders", "clients"], run)).toBe(false);
  });
});
