import { useEffect, useState } from "react";
import { PageHead } from "../components/Brand";
import { signInAvailable } from "../lib/config";
import { appUrl, getMsal, grantGraphConsent, parseConsentScopes, signInProblem } from "../lib/auth";

/**
 * #/connect?scopes=Mail.ReadBasic%20Chat.Read — linked from Microsoft 365 Copilot when a server
 * build needs a permission the person hasn't granted yet. It asks Microsoft for exactly those
 * scopes (only ones WorkWrapped uses) and then sends the person back to Copilot.
 */
export function Connect({ scopes, done }: { scopes: string | null; done: boolean }) {
  const { allowed, ignored } = parseConsentScopes(scopes);
  const [state, setState] = useState<"idle" | "working" | "done">(done ? "working" : "idle");
  const [problem, setProblem] = useState<string>();

  // Coming back from Microsoft: let MSAL finish the redirect, then say whether it worked.
  useEffect(() => {
    if (!done) return;
    let live = true;
    void getMsal()
      .then(() => {
        if (!live) return;
        const p = signInProblem();
        if (p) {
          setProblem(p);
          setState("idle");
        } else setState("done");
      })
      .catch(() => live && setState("done"));
    return () => {
      live = false;
    };
  }, [done]);

  const approve = async () => {
    setState("working");
    setProblem(undefined);
    try {
      const returnTo = appUrl(`connect?scopes=${encodeURIComponent(allowed.join(" "))}&done=1`);
      if ((await grantGraphConsent(allowed, { returnTo })) === "granted") setState("done");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Permission wasn't granted. Please try again.");
      setState("idle");
    }
  };

  return (
    <div className="page">
      <PageHead />
      <main className="page-body">
        {!signInAvailable() ? (
          <>
            <h1 className="title">Nothing to approve</h1>
            <p className="lede">This copy of WorkWrapped doesn't use Microsoft sign-in, so there are no permissions to give.</p>
          </>
        ) : state === "done" ? (
          <>
            <h1 className="title">Permission granted</h1>
            <p className="lede">Done. Go back to Copilot and ask again.</p>
          </>
        ) : allowed.length === 0 ? (
          <>
            <h1 className="title">Nothing to approve</h1>
            <p className="lede">This link doesn't list any permission WorkWrapped uses. Ask WorkWrapped in Copilot again for a fresh link.</p>
          </>
        ) : (
          <>
            <h1 className="title">Let WorkWrapped read this for you</h1>
            <p className="lede">
              To build your story in Microsoft 365 Copilot, WorkWrapped reads your own Microsoft 365 data on your behalf. Microsoft will show you exactly
              what's asked, and you can withdraw it at any time from your account's app permissions.
            </p>
            <ul className="consent-scopes" aria-label="Permissions asked for">
              {allowed.map((s) => (
                <li key={s}>
                  <code>{s}</code>
                </li>
              ))}
            </ul>
            {ignored.length ? (
              <p className="callout warn">
                {ignored.length === 1 ? "1 permission WorkWrapped doesn't use was" : `${ignored.length} permissions WorkWrapped doesn't use were`} left out.
              </p>
            ) : null}
            {problem ? (
              <p className="callout error" role="alert">
                {problem}
              </p>
            ) : null}
            <button type="button" className="btn btn-primary" disabled={state === "working"} onClick={() => void approve()}>
              {state === "working" ? "Opening Microsoft…" : "Review and approve with Microsoft"}
            </button>
          </>
        )}
      </main>
    </div>
  );
}
