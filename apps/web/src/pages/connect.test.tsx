// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const msal = vi.hoisted(() => ({
  acquireTokenRedirect: vi.fn(async (_request: { scopes: string[]; prompt: string; redirectStartPage: string }) => undefined),
  acquireTokenPopup: vi.fn(async () => ({ accessToken: "t" })),
  handleRedirectPromise: vi.fn(async () => null),
  getActiveAccount: vi.fn(() => null),
  getAllAccounts: vi.fn(() => []),
  setActiveAccount: vi.fn(),
}));

vi.mock("@azure/msal-browser", () => ({
  createNestablePublicClientApplication: async () => msal,
  InteractionRequiredAuthError: class extends Error {},
}));

vi.mock("../lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/config")>()),
  signInAvailable: () => true,
}));

beforeEach(() => {
  msal.acquireTokenRedirect.mockClear();
  msal.acquireTokenPopup.mockClear();
  window.location.hash = "#/connect?scopes=Mail.ReadBasic%20Chat.Read";
});
afterEach(() => cleanup());

describe("#/connect consent page", () => {
  it("asks Microsoft for consent to exactly the listed scopes", async () => {
    const { Connect } = await import("./Connect");
    render(<Connect scopes="Mail.ReadBasic Chat.Read" done={false} />);
    expect(screen.getByText("Mail.ReadBasic")).toBeTruthy();
    expect(screen.getByText("Chat.Read")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Review and approve with Microsoft/ }));
    await vi.waitFor(() => expect(msal.acquireTokenRedirect).toHaveBeenCalledTimes(1));
    const request = msal.acquireTokenRedirect.mock.calls[0]![0];
    expect(request.scopes).toEqual(["https://graph.microsoft.com/Mail.ReadBasic", "https://graph.microsoft.com/Chat.Read"]);
    expect(request.prompt).toBe("consent");
    expect(request.redirectStartPage).toMatch(/#\/connect\?scopes=Mail\.ReadBasic%20Chat\.Read&done=1$/);
  });

  it("ignores permissions WorkWrapped never uses", async () => {
    const { Connect } = await import("./Connect");
    render(<Connect scopes="Mail.ReadBasic Mail.Send https://graph.microsoft.com/Directory.ReadWrite.All" done={false} />);
    expect(screen.queryByText("Mail.Send")).toBeNull();
    expect(screen.getByText(/2 permissions WorkWrapped doesn't use were left out/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Review and approve with Microsoft/ }));
    await vi.waitFor(() => expect(msal.acquireTokenRedirect).toHaveBeenCalledTimes(1));
    expect(msal.acquireTokenRedirect.mock.calls[0]![0].scopes).toEqual(["https://graph.microsoft.com/Mail.ReadBasic"]);
  });

  it("has nothing to approve without any scope WorkWrapped uses", async () => {
    const { Connect } = await import("./Connect");
    render(<Connect scopes="Mail.Send" done={false} />);
    expect(screen.queryByRole("button", { name: /Review and approve/ })).toBeNull();
    expect(screen.getByText(/Nothing to approve/)).toBeTruthy();
  });

  it("says what to do next once the consent is done", async () => {
    const { Connect } = await import("./Connect");
    render(<Connect scopes="Mail.ReadBasic" done />);
    expect(await screen.findByText("Done. Go back to Copilot and ask again.")).toBeTruthy();
  });
});
