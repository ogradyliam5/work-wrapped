import { Component, Suspense, lazy, useEffect, type ComponentType, type ReactNode } from "react";
import { Landing } from "./pages/Landing";
import { signInAvailable } from "./lib/config";
import { go, useRoute } from "./router";

// Pages import `go` from here; the router itself lives in ./router so it stays tiny.
export { go, useRoute };

/**
 * Every route except the landing page is its own chunk, so the first visit downloads only
 * React, the landing page and its styles. `preload()` starts fetching a route before it's
 * needed (the same promise then backs React.lazy, so nothing loads twice).
 */
function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  let pending: Promise<{ default: ComponentType<P> }> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (component) => ({ default: component }),
      (err: unknown) => {
        pending = undefined; // let a later attempt retry after a network blip
        throw err;
      },
    ));
  return Object.assign(lazy(preload), { preload });
}

const Setup = lazyPage(() => import("./pages/Setup").then((m) => m.Setup));
const Generate = lazyPage(() => import("./pages/Generate").then((m) => m.Generate));
const PlayerPage = lazyPage(() => import("./pages/PlayerPage").then((m) => m.PlayerPage));
const ReportHub = lazyPage(() => import("./pages/ReportHub").then((m) => m.ReportHub));
const ExportPage = lazyPage(() => import("./pages/ExportPage").then((m) => m.ExportPage));
const Connect = lazyPage(() => import("./pages/Connect").then((m) => m.Connect));
const Added = lazyPage(() => import("./pages/Added").then((m) => m.Added));

/** Fetch likely next routes once the browser is idle, so moving on never waits for code. */
function preloadWhenIdle(pages: Array<{ preload: () => Promise<unknown> }>, delayMs = 0): () => void {
  const run = () => pages.forEach((p) => void p.preload().catch(() => undefined));
  let idle: number | undefined;
  const timer = setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") idle = window.requestIdleCallback(run, { timeout: 2000 });
    else run();
  }, delayMs);
  return () => {
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
  };
}

/** Routes a page almost always leads to, fetched in idle time. */
function nextRoutesOf(section: string | undefined) {
  switch (section) {
    case "setup":
    case "settings":
      return { pages: [Generate], delayMs: 0 };
    case "generate":
      // The player opens as soon as generation completes: have it ready.
      return { pages: [PlayerPage, ReportHub], delayMs: 0 };
    case "wrapped":
      // Closing the player lands on the report hub. Wait until the first scene has played in.
      return { pages: [ReportHub], delayMs: 4000 };
    case "report":
      return { pages: [PlayerPage, ExportPage], delayMs: 300 };
    case "export":
      return { pages: [ReportHub], delayMs: 1000 };
    default:
      // The landing page stays light: its links prefetch on hover, focus or touch instead.
      return { pages: [], delayMs: 0 };
  }
}

/** The page a "#/…" link opens, for prefetching on intent. */
function pageForHref(href: string) {
  const [path = "", query = ""] = href.replace(/^#\/?/, "").split("?");
  switch (path.split("/")[0]) {
    case "setup":
    case "settings":
      return Setup;
    case "generate":
      return Generate;
    case "wrapped":
      return PlayerPage;
    case "report":
      return new URLSearchParams(query).has("slide") ? PlayerPage : ReportHub;
    case "export":
      return ExportPage;
    case "connect":
      return Connect;
    default:
      return undefined;
  }
}

/** Start loading a route's code as soon as the pointer, keyboard focus or a finger reaches its link. */
function usePrefetchOnIntent() {
  useEffect(() => {
    const onIntent = (e: Event) => {
      const link = e.target instanceof Element ? e.target.closest("a[href^='#/']") : null;
      const page = link ? pageForHref(link.getAttribute("href") ?? "") : undefined;
      void page?.preload().catch(() => undefined);
    };
    const opts = { passive: true, capture: true } as const;
    document.addEventListener("pointerover", onIntent, opts);
    document.addEventListener("touchstart", onIntent, opts);
    document.addEventListener("focusin", onIntent, opts);
    return () => {
      document.removeEventListener("pointerover", onIntent, opts);
      document.removeEventListener("touchstart", onIntent, opts);
      document.removeEventListener("focusin", onIntent, opts);
    };
  }, []);
}

/** Shown only while a route's code is still downloading; invisible for fast loads. */
function RouteFallback({ dark }: { dark?: boolean }) {
  return (
    <div className={dark ? "route-fallback route-fallback--dark" : "route-fallback"} aria-busy="true">
      <span className="route-fallback__dots" role="status" aria-label="Loading">
        <span />
        <span />
        <span />
      </span>
    </div>
  );
}

/** A route chunk that can't be fetched (offline, or a newer deployment replaced it). */
class RouteErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false });
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page-body">
        <h1 className="title">That page didn't load</h1>
        <p className="lede">Check your connection, then reload. Your Wrapped reports are still saved in this browser.</p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}

export function App() {
  const { path, query } = useRoute();
  const [section, id] = path;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [section, id]);
  useEffect(() => {
    const next = nextRoutesOf(section);
    return next.pages.length > 0 ? preloadWhenIdle(next.pages, next.delayMs) : undefined;
  }, [section]);
  usePrefetchOnIntent();
  const dark = section === "wrapped" || (section === "report" && query.has("slide"));
  return (
    <RouteErrorBoundary resetKey={`${section ?? ""}/${id ?? ""}`}>
      <Suspense fallback={<RouteFallback dark={dark} />}>{route(section, id, query)}</Suspense>
    </RouteErrorBoundary>
  );
}

function route(section: string | undefined, id: string | undefined, query: URLSearchParams) {
  switch (section) {
    case "setup":
      return <Setup source={query.get("source") === "graph" ? "graph" : "demo"} />;
    case "settings":
      // Deep link from the WorkWrapped agent / MCP server: preferences and data controls.
      return <Setup source={signInAvailable() ? "graph" : "demo"} />;
    case "generate":
      // "#/generate?year=2026" from the agent starts at setup; generation always needs an explicit click.
      if (query.has("year") || !sessionStorage.getItem("ww:pending-run")) return <Setup source={signInAvailable() ? "graph" : "demo"} year={Number(query.get("year")) || undefined} />;
      return <Generate />;
    case "wrapped":
      return id ? <PlayerPage reportId={id} start={Number(query.get("scene") ?? 0)} /> : <Landing />;
    case "report":
      if (id && query.has("slide")) return <PlayerPage reportId={id} start={0} startSlideId={query.get("slide") ?? undefined} />;
      return id ? <ReportHub reportId={id} tab={query.get("tab") ?? "highlights"} /> : <Landing />;
    case "export":
      return id ? <ExportPage reportId={id} token={query.get("t") ?? undefined} /> : <Landing />;
    case "connect":
      // "#/connect?scopes=Mail.ReadBasic%20Chat.Read" from the Copilot add-on: consent for exactly those permissions.
      return <Connect scopes={query.get("scopes")} done={query.get("done") === "1"} />;
    case "added": {
      // The hosted service's admin consent comes back here (via the server's /added). Only a plain error code is shown.
      const error = query.get("error");
      return <Added {...(error === null ? {} : { error: /^[a-z_]{1,64}$/.test(error) ? error : "unknown" })} />;
    }
    default:
      return <Landing />;
  }
}
