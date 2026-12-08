/**
 * Minimal local MCP Apps host for previewing the WorkWrapped player without Copilot.
 * It talks to the local MCP server (dev auth) over JSON-RPC, renders the ui:// resource in a
 * sandboxed iframe and bridges it with ext-apps' AppBridge, roughly like Microsoft 365
 * Copilot: tool input/result, tools/call proxying, open-link, fullscreen display mode.
 *
 *   pnpm --filter @workwrapped/mcp-server start        (terminal 1, WW_AUTH=dev)
 *   pnpm --filter @workwrapped/mcp-server dev:host     (terminal 2) -> http://localhost:5180
 *   http://localhost:5180/?fresh                        -> no demo first: the setup view (server builds)
 */
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";

const log = (msg: string) => {
  const el = document.getElementById("log")!;
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`;
};

let id = 0;
async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  // Calls that carry a progressToken (the app's callServerTool adds one) are answered over SSE.
  const body = await res.text();
  const raw = (res.headers.get("content-type") ?? "").includes("text/event-stream")
    ? (body.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).reverse().find((d) => /"(result|error)"/.test(d)) ?? "{}")
    : body;
  const json = JSON.parse(raw) as { result?: T; error?: { message: string } };
  if (json.error) throw new Error(json.error.message);
  return json.result as T;
}

type CallResult = { content?: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; _meta?: Record<string, unknown>; isError?: boolean };

async function main() {
  const status = await rpc<CallResult>("tools/call", { name: "get_wrapped_status", arguments: {} });
  if (!status.structuredContent?.hasReport && !new URLSearchParams(location.search).has("fresh")) {
    log("no report yet: generating a demo from synthetic data");
    await rpc("tools/call", { name: "generate_wrapped", arguments: { source: "demo" } });
  }
  const toolArgs = { startAt: new URLSearchParams(location.search).get("startAt") ?? undefined };
  const result = await rpc<CallResult>("tools/call", { name: "open_wrapped", arguments: toolArgs.startAt ? toolArgs : {} });
  document.getElementById("text")!.textContent = result.content?.[0]?.text ?? "";

  const resource = await rpc<{ contents: { text: string; mimeType: string }[] }>("resources/read", { uri: "ui://workwrapped/player.html" });
  const html = resource.contents[0]!.text;
  log(`resource ${resource.contents[0]!.mimeType}, ${Math.round(html.length / 1024)} KB`);

  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.title = "WorkWrapped";
  document.getElementById("frame-slot")!.appendChild(iframe);

  const dark = document.getElementById("dark") as HTMLInputElement;
  const hostContext = () => ({
    theme: dark.checked ? ("dark" as const) : ("light" as const),
    displayMode: document.body.classList.contains("fullscreen") ? ("fullscreen" as const) : ("inline" as const),
    availableDisplayModes: ["inline" as const, "fullscreen" as const],
    locale: "en-GB",
    platform: "web" as const,
    containerDimensions: { maxHeight: 560 },
  });

  const bridge = new AppBridge(
    null,
    { name: "WorkWrapped dev host", version: "0.1.0" },
    { serverTools: {}, openLinks: {}, updateModelContext: { text: {} } },
    { hostContext: hostContext() },
  );
  bridge.oncalltool = async (params) => {
    log(`app -> tools/call ${params.name}`);
    return rpc("tools/call", params);
  };
  bridge.onopenlink = async ({ url }) => {
    log(`app -> open link ${url}`);
    window.open(url, "_blank", "noopener");
    return {};
  };
  bridge.onrequestdisplaymode = async ({ mode }) => {
    log(`app -> display mode ${mode}`);
    document.body.classList.toggle("fullscreen", mode === "fullscreen");
    bridge.setHostContext(hostContext());
    return { mode: mode === "pip" ? "inline" : mode };
  };
  bridge.onupdatemodelcontext = async (params) => {
    log(`app -> model context: ${JSON.stringify(params.content ?? params.structuredContent).slice(0, 160)}`);
    return {};
  };
  bridge.onsizechange = ({ height }) => {
    if (height && !document.body.classList.contains("fullscreen")) iframe.style.height = `${Math.ceil(height)}px`;
  };
  bridge.oninitialized = () => {
    log("app initialised; sending tool input and result");
    void bridge.sendToolInput({ arguments: toolArgs.startAt ? toolArgs : {} });
    void bridge.sendToolResult(result as never);
  };
  dark.addEventListener("change", () => bridge.setHostContext(hostContext()));

  await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
  iframe.srcdoc = html;
}

main().catch((err) => log(`error: ${err instanceof Error ? err.message : String(err)}`));
