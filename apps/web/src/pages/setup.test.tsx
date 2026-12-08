// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../lib/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/store")>()),
  loadPreferences: async () => undefined,
}));

afterEach(() => cleanup());

describe("setup page periods", () => {
  it("treats a ?year= link for an older year as that calendar year, not custom dates", async () => {
    const { Setup } = await import("./Setup");
    render(<Setup source="demo" year={2024} />);
    expect(await screen.findByText(/^2024: 2024-01-01 to 2024-12-31/)).toBeTruthy();
    expect((screen.getByRole("radio", { name: "2024" }) as HTMLInputElement).checked).toBe(true);
  });
});
