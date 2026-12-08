// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { periodPresets } from "@workwrapped/pipeline/period";
import { ConsentView, ProgressView, SetupView, type ToolResultLike } from "../../app/views";
import { APP_META_KEY, type SetupPayload } from "../tools";
import type { JobState } from "../generation/jobs";

afterEach(() => cleanup());

const setup: SetupPayload = { today: "2026-12-06", detail: "metadata-only", hasReport: false };
const job = (patch: Partial<JobState> = {}): JobState => ({
  jobId: "job_1",
  stage: "acquiring",
  percent: 30,
  message: "Reading Meetings (120 so far)",
  counts: { Meetings: 120 },
  startedAt: "2026-12-06T12:00:00Z",
  updatedAt: "2026-12-06T12:00:10Z",
  ...patch,
});
const progressResult = (j: JobState): ToolResultLike => ({ content: [{ type: "text", text: "Started" }], structuredContent: { started: true, job: j }, _meta: { [APP_META_KEY]: { view: "progress", job: j } } });

describe("setup view", () => {
  it("offers the shared period presets, custom dates with a name and the detail level, without a <form>", () => {
    const { container } = render(<SetupView setup={setup} call={vi.fn()} show={vi.fn()} />);
    for (const p of periodPresets(new Date("2026-12-06T12:00:00Z"))) expect(screen.getByRole("radio", { name: new RegExp(`^${p.label}`) })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Choose dates/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Metadata only/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /short previews/ })).toBeTruthy();
    expect(container.querySelector("form")).toBeNull();
  });

  it("starts a build for the chosen preset and detail level", async () => {
    const call = vi.fn(async () => progressResult(job({ stage: "queued", percent: 0 })));
    const show = vi.fn();
    render(<SetupView setup={setup} call={call} show={show} />);
    fireEvent.click(screen.getByRole("radio", { name: /Last 6 months/ }));
    fireEvent.click(screen.getByRole("radio", { name: /short previews/ }));
    fireEvent.click(screen.getByRole("button", { name: /Build my story/ }));
    await waitFor(() => expect(show).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith("start_generation", { period: { preset: "last-6-months" }, detail: "metadata-and-snippets" });
  });

  it("starts a build for custom dates with the person's own name", async () => {
    const call = vi.fn(async () => progressResult(job()));
    const show = vi.fn();
    render(<SetupView setup={setup} call={call} show={show} />);
    fireEvent.click(screen.getByRole("radio", { name: /Choose dates/ }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-03-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-08-31" } });
    fireEvent.change(screen.getByLabelText(/Name it/), { target: { value: "Promotion period" } });
    fireEvent.click(screen.getByRole("button", { name: /Build my Promotion period story/ }));
    await waitFor(() => expect(show).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith("start_generation", { period: { from: "2026-03-01", to: "2026-08-31", name: "Promotion period" }, detail: "metadata-only" });
  });

  it("explains a period that can't be used and doesn't start", () => {
    const call = vi.fn();
    render(<SetupView setup={setup} call={call} show={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: /Choose dates/ }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-08-31" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-01" } });
    expect(screen.getByRole("alert").textContent).toMatch(/before the start/);
    expect((screen.getByRole("button", { name: /Build my story/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the server's refusal", async () => {
    const call = vi.fn(async () => ({ isError: true, content: [{ type: "text", text: "Stories can't be built here." }] }));
    render(<SetupView setup={setup} call={call} show={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Build my story/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/can't be built here/);
  });
});

describe("progress view", () => {
  it("long-polls get_generation_status and plays the story when it is complete", async () => {
    const done = job({ stage: "complete", percent: 100, message: "Your story is ready", reportId: "rep_new" });
    const story: ToolResultLike = { content: [{ type: "text", text: "ready" }], structuredContent: { reportId: "rep_new" } };
    const call = vi.fn(async (name: string) => (name === "get_generation_status" ? { content: [], structuredContent: { found: true, job: done } } : story));
    const show = vi.fn();
    render(<ProgressView job={job()} call={call} show={show} onRestart={vi.fn()} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("30");
    expect(screen.getByText("Meetings")).toBeTruthy();
    await waitFor(() => expect(show).toHaveBeenCalledWith(story));
    expect(call).toHaveBeenCalledWith("get_generation_status", { jobId: "job_1", waitSeconds: expect.any(Number) });
    expect(call).toHaveBeenCalledWith("open_wrapped", { reportId: "rep_new" });
  });

  it("cancels the build, and offers to start again after a failure", async () => {
    let stage: JobState["stage"] = "acquiring";
    const call = vi.fn(async (name: string) => {
      if (name === "cancel_generation") stage = "cancelled";
      await new Promise((r) => setTimeout(r, 5));
      return { content: [], structuredContent: { found: true, job: job({ stage, message: stage === "cancelled" ? "The build was cancelled. Nothing was saved." : "Reading" }) } };
    });
    const onRestart = vi.fn();
    render(<ProgressView job={job()} call={call} show={vi.fn()} onRestart={onRestart} />);
    fireEvent.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(await screen.findByText(/Nothing was saved/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Start again/ }));
    expect(onRestart).toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith("cancel_generation", { jobId: "job_1" });
  });
});

describe("consent view", () => {
  it("links to the consent page with the scopes it asks for", () => {
    const openLink = vi.fn();
    const url = "https://wrapped.example/#/connect?scopes=Chat.Read%20Mail.ReadBasic";
    render(<ConsentView consent={{ url, scopes: ["Chat.Read", "Mail.ReadBasic"], message: "WorkWrapped needs your permission." }} openLink={openLink} onRestart={vi.fn()} />);
    expect(screen.getByText("Chat.Read")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Give permission/ }));
    expect(openLink).toHaveBeenCalledWith(url);
  });
});
