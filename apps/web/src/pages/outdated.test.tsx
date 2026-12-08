// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// A story saved by an older version that no longer matches the schema.
vi.mock("../lib/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/store")>();
  return {
    ...real,
    loadReport: async (reportId: string) => ({ outdated: true as const, reportId }),
    loadVersions: async () => [],
    reportSource: async () => "graph" as const,
  };
});

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("outdated saved stories", () => {
  it("offers to build again when a saved story is outdated (player)", async () => {
    const { PlayerPage } = await import("./PlayerPage");
    render(<PlayerPage reportId="r1" start={0} />);
    expect(await screen.findByText("This story was made by an older version of WorkWrapped. Build it again to see it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build again" }));
    // A story built from real data is rebuilt from real data, not the sample year.
    expect(window.location.hash).toBe("#/setup?source=graph");
  });

  it("offers to build again when a saved story is outdated (report hub)", async () => {
    const { ReportHub } = await import("./ReportHub");
    render(<ReportHub reportId="r1" tab="highlights" />);
    expect(await screen.findByText("This story was made by an older version of WorkWrapped. Build it again to see it.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Build again" }));
    expect(window.location.hash).toBe("#/setup?source=graph");
  });
});
