import { startTransition, useEffect, useState } from "react";

/** Hash routing: works on any static host, in a Teams tab and from MCP deep links. */
export function useRoute(): { path: string[]; query: URLSearchParams } {
  const read = () => {
    const raw = window.location.hash.replace(/^#\/?/, "");
    const [p = "", q = ""] = raw.split("?");
    return { path: p.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    // A transition keeps the current page on screen while the next route's code loads,
    // instead of flashing the Suspense fallback for a few milliseconds.
    const on = () => startTransition(() => setRoute(read()));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export const go = (to: string) => {
  window.location.hash = to.startsWith("#") ? to : `#/${to.replace(/^\//, "")}`;
};
