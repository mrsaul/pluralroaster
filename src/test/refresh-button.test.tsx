import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

const toast = vi.fn();
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast }) }));

import { RefreshButton } from "@/components/RefreshButton";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("RefreshButton", () => {
  beforeEach(() => toast.mockClear());

  it("calls onRefresh once on a double click while running", async () => {
    const d = deferred<boolean>();
    const onRefresh = vi.fn(() => d.promise);
    render(<RefreshButton variant="icon" onRefresh={onRefresh} />);
    const btn = screen.getByRole("button", { name: "Actualiser" });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    await act(async () => { d.resolve(true); await d.promise; });
    expect((btn as HTMLButtonElement).disabled).toBe(false);
  });

  it("failure shows the toast", async () => {
    render(<RefreshButton variant="icon" onRefresh={async () => false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Actualiser" })); });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Échec de l'actualisation", variant: "destructive" }));
  });

  it("a throw shows the toast", async () => {
    render(<RefreshButton variant="icon" onRefresh={async () => { throw new Error("boom"); }} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Actualiser" })); });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Échec de l'actualisation" }));
  });

  it("success shows no toast", async () => {
    render(<RefreshButton variant="icon" onRefresh={async () => true} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Actualiser" })); });
    expect(toast).not.toHaveBeenCalled();
  });

  it("full variant shows freshness", () => {
    const threeMinAgo = new Date(Date.now() - 3 * 60 * 1000 - 5000);
    render(<RefreshButton variant="full" onRefresh={async () => true} lastUpdated={threeMinAgo} />);
    expect(screen.getByRole("button", { name: "Actualiser" }).textContent).toContain("il y a 3 minutes");
  });
});
