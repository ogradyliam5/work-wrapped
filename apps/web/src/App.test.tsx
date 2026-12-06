// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { App, go } from "./App";

beforeAll(() => {
  window.scrollTo = () => {}; // not implemented in jsdom
});
afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("App routing", () => {
  it("renders the landing page straight away", () => {
    window.location.hash = "#/";
    render(<App />);
    expect(screen.getByRole("heading", { name: /Your work/ })).toBeTruthy();
  });

  it("loads a route's code when it's first opened", async () => {
    window.location.hash = "#/";
    render(<App />);
    await act(async () => go("setup?source=demo"));
    expect(await screen.findByRole("heading", { name: "Explore a sample year" }, { timeout: 15000 })).toBeTruthy();
  });
});
