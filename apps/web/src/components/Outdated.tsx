import { go } from "../router";

/** Shown instead of a story saved by an older version that no longer loads. */
export function OutdatedStory() {
  return (
    <main className="page-body">
      <h1 className="title">Time for a fresh story</h1>
      <p className="lede">This story was made by an older version of WorkWrapped. Build it again to see it.</p>
      <button type="button" className="btn btn-primary" onClick={() => go("setup")}>
        Build again
      </button>
    </main>
  );
}
