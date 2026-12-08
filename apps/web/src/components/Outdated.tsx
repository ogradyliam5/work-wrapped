import { go } from "../router";

/** Shown instead of a story saved by an older version that no longer loads. */
export function OutdatedStory({ source }: { source: "demo" | "graph" }) {
  return (
    <main className="page-body">
      <h1 className="title">Time for a fresh story</h1>
      <p className="lede">This story was made by an older version of WorkWrapped. Build it again to see it.</p>
      {/* Rebuilt from the same kind of data it was made from: your own Microsoft 365, or the sample year. */}
      <button type="button" className="btn btn-primary" onClick={() => go(`setup?source=${source}`)}>
        Build again
      </button>
    </main>
  );
}
