import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ fail: false }));
vi.mock("@/services/roasting", () => ({
  getRoastingInputs: async () => {
    if (h.fail) throw new Error("network down");
    return { stockKg: {}, productPercent: {}, defaultPercent: 15, productNames: {} };
  },
  getOpenRoastingLines: async () => {
    if (h.fail) throw new Error("network down");
    return [];
  },
  addRoastedStock: vi.fn(), setGreenPercent: vi.fn(), setDefaultGreenPercent: vi.fn(),
}));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { useRoastingNeeds } from "@/hooks/useRoasting";

describe("useRoastingNeeds after a failed refetch", () => {
  it("keeps the computed needs and hides the error while data exists", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useRoastingNeeds(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await waitFor(() => expect(result.current.needs).not.toBeNull());
    h.fail = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["roasting-inputs"] });
    });
    await waitFor(() => expect(client.getQueryState(["roasting-inputs"])?.status).toBe("error"));
    expect(result.current.needs).not.toBeNull();
    expect(result.current.error).toBeNull();
  });
});
