import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MandateBanner } from "@/components/MandateBanner";
import { Toaster } from "@/components/ui/toaster";
import * as mandate from "@/services/mandate";

vi.mock("@/services/mandate", () => ({
  getMyMandate: vi.fn(),
  requestMandateLink: vi.fn(),
}));

const getMyMandate = vi.mocked(mandate.getMyMandate);
const requestMandateLink = vi.mocked(mandate.requestMandateLink);

function renderBanner() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MandateBanner />
      <Toaster />
    </QueryClientProvider>,
  );
}

const BUTTON = "Recevoir le lien de signature";

describe("MandateBanner", () => {
  beforeEach(() => vi.clearAllMocks());

  it("missing: shows title, sentence and button", async () => {
    getMyMandate.mockResolvedValue({ state: "missing", exempt: false, linkRequestedAt: null });
    renderBanner();
    expect(await screen.findByText("⚠ Mandat de prélèvement non signé")).toBeInTheDocument();
    expect(screen.getByText("Il est obligatoire pour régler vos factures.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUTTON })).toBeEnabled();
  });

  it("pending: only the pending sentence, no button", async () => {
    getMyMandate.mockResolvedValue({ state: "pending", exempt: false, linkRequestedAt: null });
    renderBanner();
    expect(await screen.findByText("Votre mandat de prélèvement est en cours de validation.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/non signé/)).toBeNull();
  });

  it.each([
    ["signed", { state: "signed", exempt: false, linkRequestedAt: null }],
    ["unknown", { state: "unknown", exempt: false, linkRequestedAt: null }],
    ["exempt", { state: "missing", exempt: true, linkRequestedAt: null }],
    ["null", null],
  ] as const)("%s: renders nothing", async (_n, value) => {
    getMyMandate.mockResolvedValue(value as never);
    const { container } = renderBanner();
    await waitFor(() => expect(getMyMandate).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
  });

  it("renders nothing when the query errors", async () => {
    getMyMandate.mockRejectedValue(new Error("boom"));
    renderBanner();
    await waitFor(() => expect(getMyMandate).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("requested within 24 h: button disabled with the requested label", async () => {
    getMyMandate.mockResolvedValue({
      state: "missing", exempt: false,
      linkRequestedAt: new Date(Date.now() - 3600_000).toISOString(),
    });
    renderBanner();
    const btn = await screen.findByRole("button", { name: "Lien demandé aujourd'hui" });
    expect(btn).toBeDisabled();
  });

  it("requested more than 24 h ago: button is active again", async () => {
    getMyMandate.mockResolvedValue({
      state: "missing", exempt: false,
      linkRequestedAt: new Date(Date.now() - 25 * 3600_000).toISOString(),
    });
    renderBanner();
    expect(await screen.findByRole("button", { name: BUTTON })).toBeEnabled();
  });

  it("sent: toast with the recipient and button switches to requested", async () => {
    getMyMandate.mockResolvedValue({ state: "missing", exempt: false, linkRequestedAt: null });
    requestMandateLink.mockResolvedValue({ result: "sent", recipient: "Marie" });
    renderBanner();
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }));
    expect(await screen.findByText("Lien envoyé à Marie")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lien demandé aujourd'hui" })).toBeDisabled();
  });

  it("owner_notified: fallback toast", async () => {
    getMyMandate.mockResolvedValue({ state: "missing", exempt: false, linkRequestedAt: null });
    requestMandateLink.mockResolvedValue({ result: "owner_notified" });
    renderBanner();
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }));
    expect(await screen.findByText("Demande envoyée, vous recevrez le lien par email très vite")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Lien demandé aujourd'hui" })).toBeDisabled();
  });

  it("already_requested: switches to requested state without an error toast", async () => {
    getMyMandate.mockResolvedValue({ state: "missing", exempt: false, linkRequestedAt: null });
    requestMandateLink.mockResolvedValue({ result: "already_requested" });
    renderBanner();
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }));
    expect(await screen.findByRole("button", { name: "Lien demandé aujourd'hui" })).toBeDisabled();
    expect(screen.queryByText(/Impossible/)).toBeNull();
  });

  it("not_needed: refetches and the banner disappears", async () => {
    getMyMandate
      .mockResolvedValueOnce({ state: "missing", exempt: false, linkRequestedAt: null })
      .mockResolvedValue({ state: "signed", exempt: false, linkRequestedAt: null });
    requestMandateLink.mockResolvedValue({ result: "not_needed" });
    renderBanner();
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("error: destructive toast and the button stays enabled", async () => {
    getMyMandate.mockResolvedValue({ state: "missing", exempt: false, linkRequestedAt: null });
    requestMandateLink.mockRejectedValue(new Error("502"));
    renderBanner();
    fireEvent.click(await screen.findByRole("button", { name: BUTTON }));
    expect(await screen.findByText("Impossible d'envoyer la demande, réessayez.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: BUTTON })).toBeEnabled();
  });
});
