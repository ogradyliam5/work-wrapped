import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { WrappedSlide } from "@workwrapped/schema";
import { WrappedPlayer } from "@workwrapped/wrapped-ui";
import {
  bridge,
  callTool,
  chooseDefining,
  connect,
  loadEvidence,
  openLink,
  reportViewing,
  requestExport,
  retryOpen,
  setDisplayMode,
  showResult,
  showSetup,
  type EvidenceItem,
} from "./bridge";
import { ConsentView, ProgressView, SetupView } from "./views";
import "./app.css";

const SOURCE_LABEL: Record<string, string> = {
  "mail-sent": "Email you sent",
  "mail-received": "Email you received",
  calendar: "Meeting",
  "teams-chat": "Teams chat",
  "teams-channel": "Teams channel",
  files: "File",
  planner: "Planner task",
  todo: "To Do task",
  transcript: "Meeting transcript",
};

// The embedded WrappedPlayer needs at least 560px of height (wrapped-ui .ww-root--embedded).
const INLINE_MIN = 560;
const INLINE_MAX = 640;

function useBridge() {
  return useSyncExternalStore(bridge.subscribe, bridge.getState);
}

function usePrefersReducedMotion() {
  const query = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;
  const [reduced, setReduced] = useState(!!query?.matches);
  useEffect(() => {
    if (!query) return;
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [query]);
  return reduced;
}

function StateCard(props: { title: string; body?: string; error?: boolean; busy?: boolean; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="wwapp-state" role={props.error ? "alert" : "status"} aria-live="polite">
      {props.busy ? <div className="wwapp-spinner" aria-hidden="true" /> : null}
      <h2 className={props.error ? "wwapp-error" : undefined}>{props.title}</h2>
      {props.body ? <p>{props.body}</p> : null}
      {props.action ? (
        <button type="button" className="wwapp-btn wwapp-btn-primary" onClick={props.action.onClick}>
          {props.action.label}
        </button>
      ) : null}
    </div>
  );
}

interface EvidenceSheetState {
  loading: boolean;
  title?: string;
  items?: EvidenceItem[];
  error?: string;
}

function EvidenceSheet(props: { sheet: EvidenceSheetState; onClose: () => void; onOpen?: (url: string) => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const { sheet } = props;
  return (
    <div className="wwapp-sheet-backdrop" onClick={props.onClose}>
      <section className="wwapp-sheet" role="dialog" aria-modal="true" aria-labelledby="wwapp-ev-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="wwapp-ev-title">{sheet.title ? `How we know: ${sheet.title}` : "How we know"}</h2>
          <button ref={closeRef} type="button" className="wwapp-btn" onClick={props.onClose}>
            Close
          </button>
        </header>
        {sheet.loading ? (
          <p className="wwapp-meta">Gathering the evidence…</p>
        ) : sheet.error ? (
          <p className="wwapp-error">{sheet.error}</p>
        ) : sheet.items && sheet.items.length ? (
          <ul>
            {sheet.items.map((item) => (
              <li key={item.evidenceId}>
                <span className="wwapp-meta">
                  {SOURCE_LABEL[item.sourceType] ?? item.sourceType} · {new Date(item.occurredAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                  {item.accessStatus !== "accessible" ? ` · ${item.accessStatus}` : ""}
                </span>
                {item.title ? <strong>{item.title}</strong> : null}
                {item.excerpt ? <p className="wwapp-excerpt">“{item.excerpt}”</p> : null}
                {item.link && props.onOpen ? (
                  <div>
                    <button type="button" className="wwapp-btn" onClick={() => props.onOpen?.(item.link!)}>
                      Open source
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="wwapp-meta">No evidence items are stored for this scene.</p>
        )}
      </section>
    </div>
  );
}

function Player() {
  const s = useBridge();
  const reducedMotion = usePrefersReducedMotion();
  const [toast, setToast] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<EvidenceSheetState>();
  // Where the user is, so a re-planned story (e.g. after choosing a defining achievement) resumes on the same scene.
  const positionRef = useRef<{ index: number; id?: string; scene?: string }>({ index: 0 });
  const startRef = useRef<{ signature: string; index: number } | undefined>(undefined);

  const payload = s.payload;
  const fullscreen = s.displayMode === "fullscreen";

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // The player is keyed by this signature, so a new slide set (e.g. after a review) re-mounts it in the
  // same render; the old instance never sees the new slides at a stale index.
  const slidesSignature = payload ? `${payload.reportId}:${payload.version}:${payload.slides.length}` : "";

  const inlineHeight = useMemo(() => {
    const dims = s.hostContext?.containerDimensions as { maxHeight?: number; height?: number } | undefined;
    const max = dims?.height ?? dims?.maxHeight;
    return Math.max(INLINE_MIN, Math.min(INLINE_MAX, typeof max === "number" && max > 0 ? max - 48 : INLINE_MAX));
  }, [s.hostContext]);

  const onExport = useCallback(
    async (ids: string[]) => {
      if (!payload || busy) return;
      setBusy(true);
      try {
        const { url } = await requestExport(payload.reportId, ids);
        const opened = s.canOpenLinks && (await openLink(url));
        const minutes = Math.round(payload.exportTtlSeconds / 60);
        setToast(opened ? `Export page opened. The private link expires in ${minutes} minutes.` : `Your export link is ready in the chat (expires in ${minutes} minutes).`);
      } catch {
        setToast("Couldn't create an export link. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [payload, busy, s.canOpenLinks],
  );

  const onChooseDefining = useCallback(
    async (eventId: string) => {
      if (!payload || busy) return;
      setBusy(true);
      try {
        setToast(await chooseDefining(payload.reportId, eventId));
      } catch (err) {
        setToast(err instanceof Error ? err.message : "Couldn't save your choice. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [payload, busy],
  );

  const onOpenEvidence = useCallback(
    async (evidenceIds: string[]) => {
      if (!payload) return;
      setSheet({ loading: true });
      try {
        const { title, items } = await loadEvidence(payload.reportId, evidenceIds);
        setSheet({ loading: false, title, items });
      } catch {
        setSheet({ loading: false, error: "Couldn't load the evidence. Please try again." });
      }
    },
    [payload],
  );

  const onOpenLink = useCallback(
    async (url: string) => {
      if (!(await openLink(url))) setToast("Couldn't open that link here.");
    },
    [],
  );

  const onSlideChange = useCallback(
    (i: number, slide: WrappedSlide) => {
      positionRef.current = { index: i, id: slide.id, scene: slide.scene };
      if (payload) reportViewing(`The user is viewing scene ${i + 1} of ${payload.slides.length} in their WorkWrapped story: "${slide.headline}" (${slide.scene}). Don't repeat what's on screen.`);
    },
    [payload],
  );

  if (s.phase === "view" && s.view) {
    const view = s.view;
    return (
      <div className="wwapp-root" data-mode="inline">
        {view.view === "setup" ? (
          s.canCallTools ? (
            <SetupView setup={view.setup} call={callTool} show={showResult} />
          ) : (
            <StateCard title="No WorkWrapped to show yet" body="Ask me to build your WorkWrapped, or build it in the web app." />
          )
        ) : view.view === "progress" ? (
          <ProgressView key={view.job.jobId} job={view.job} call={callTool} show={showResult} onRestart={showSetup} />
        ) : (
          <ConsentView consent={view.consent} openLink={s.canOpenLinks ? (url) => void onOpenLink(url) : undefined} onRestart={showSetup} />
        )}
      </div>
    );
  }
  if (s.phase === "connecting" || s.phase === "waiting") {
    return <StateCard busy title="Unwrapping your year…" body="Gathering your WorkWrapped story." />;
  }
  if (s.phase === "error" && !payload) {
    return (
      <StateCard
        error
        title="Something went wrong"
        body={s.message ?? "Your WorkWrapped couldn't be shown."}
        action={s.canCallTools ? { label: "Try again", onClick: () => void retryOpen() } : s.link && s.canOpenLinks ? { label: "Open in WorkWrapped", onClick: () => void openLink(s.link!) } : undefined}
      />
    );
  }
  if (s.phase === "empty" || !payload) {
    return (
      <StateCard
        title="No WorkWrapped to show yet"
        body={s.message}
        action={s.link && s.canOpenLinks ? { label: "Open WorkWrapped", onClick: () => void openLink(s.link!) } : undefined}
      />
    );
  }

  const canFullscreen = s.fullscreen !== "no";
  const actionsEnabled = s.canCallTools;
  const resumeIndex = () => {
    const { index, id, scene } = positionRef.current;
    const byId = payload.slides.findIndex((x) => x.id === id);
    if (byId >= 0) return byId;
    const byScene = payload.slides.findIndex((x) => x.scene === scene);
    return byScene >= 0 ? byScene : Math.min(index, payload.slides.length - 1);
  };
  if (startRef.current?.signature !== slidesSignature) {
    startRef.current = { signature: slidesSignature, index: startRef.current ? resumeIndex() : payload.initialIndex };
  }
  const startIndex = startRef.current.index;

  return (
    <div className="wwapp-root" data-mode={fullscreen ? "fullscreen" : "inline"}>
      <div className="wwapp-toolbar">
        <span className="wwapp-title">
          {payload.firstName}'s WorkWrapped {payload.periodLabel}
        </span>
        <div className="wwapp-actions">
          {canFullscreen ? (
            <button type="button" className={fullscreen ? "wwapp-btn" : "wwapp-btn wwapp-btn-primary"} onClick={() => void setDisplayMode(fullscreen ? "inline" : "fullscreen")}>
              {fullscreen ? "Exit full screen" : "Play full screen"}
            </button>
          ) : null}
          {actionsEnabled && !fullscreen ? (
            <button type="button" className="wwapp-btn" disabled={busy} onClick={() => void onExport([])}>
              Export
            </button>
          ) : null}
        </div>
      </div>
      <div className="wwapp-stage" style={fullscreen ? undefined : { height: inlineHeight }}>
        <WrappedPlayer
          key={slidesSignature}
          slides={payload.slides}
          mode={payload.mode}
          // With server tools, evidence (incl. excerpts) is fetched on demand into our sheet; without
          // them, the player's own sheet shows the metadata-only evidence from the payload.
          evidence={actionsEnabled ? undefined : payload.evidence}
          initialIndex={startIndex}
          embedded
          autoAdvance={fullscreen && !reducedMotion}
          reducedMotion={reducedMotion}
          onExport={actionsEnabled ? (ids: string[]) => void onExport(ids) : undefined}
          onChooseDefiningAchievement={actionsEnabled ? (id: string) => void onChooseDefining(id) : undefined}
          onOpenEvidence={actionsEnabled ? (ids: string[]) => void onOpenEvidence(ids) : undefined}
          onOpenLink={s.canOpenLinks ? (url: string) => void onOpenLink(url) : undefined}
          onClose={fullscreen ? () => void setDisplayMode("inline") : undefined}
          onSlideChange={onSlideChange}
        />
        {sheet ? <EvidenceSheet sheet={sheet} onClose={() => setSheet(undefined)} onOpen={s.canOpenLinks ? (url) => void onOpenLink(url) : undefined} /> : null}
        {toast ? (
          <div className="wwapp-toast" role="status" aria-live="polite">
            {toast}
          </div>
        ) : null}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Player />
  </StrictMode>,
);
void connect();
