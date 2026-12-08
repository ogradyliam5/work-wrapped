import {
  InteractionRequiredAuthError,
  createNestablePublicClientApplication,
  type AccountInfo,
  type IPublicClientApplication,
} from "@azure/msal-browser";
import { config, signInAvailable } from "./config";

/**
 * Delegated sign-in for the signed-in employee only. Tokens live in MSAL's session cache,
 * are never written to the report, never sent to the MCP App and never leave the browser
 * except to Microsoft Graph.
 *
 * In a normal browser tab sign-in is a same-tab redirect: no popup to get blocked or lost
 * behind windows, and no time limit while someone completes MFA. Inside Teams, Outlook or
 * any other frame (where Microsoft's sign-in page can't be shown) it falls back to Nested
 * App Authentication or a popup.
 */

let pca: IPublicClientApplication | undefined;
let redirectError: Error | undefined;

/** `redirect.html` beside the app, e.g. https://host/redirect.html (must be a registered SPA redirect URI). */
export function redirectPageUrl(location: Pick<Location, "origin" | "pathname"> = window.location): string {
  return new URL("redirect.html", location.origin + location.pathname).href;
}

/** The app URL for a hash route, e.g. appUrl("generate") → https://host/#/generate. */
export function appUrl(route: string, location: Pick<Location, "origin" | "pathname"> = window.location): string {
  return `${location.origin}${location.pathname}#/${route.replace(/^#?\/?/, "")}`;
}

export function isFramed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** Popups wait this long for the person to finish signing in (MSAL's default of 60 s is too short for MFA). */
export const POPUP_TIMEOUT_MS = 10 * 60_000;

/**
 * Inside Teams, Outlook or the Microsoft 365 app, TeamsJS must be initialised before MSAL so that
 * Nested App Authentication can use the host's sign-in. Loaded only when framed; elsewhere (or in a
 * host that isn't Microsoft 365) it gives up quickly and the popup path is used.
 */
async function initialiseHostIfFramed(): Promise<void> {
  if (!isFramed()) return;
  try {
    const { app } = await import("@microsoft/teams-js");
    await Promise.race([app.initialize(), new Promise((_, reject) => setTimeout(() => reject(new Error("not a Microsoft 365 host")), 3000))]);
  } catch {
    // Not hosted by Teams/Outlook/M365: MSAL falls back to a popup.
  }
}

export async function getMsal(): Promise<IPublicClientApplication | undefined> {
  if (!signInAvailable()) return undefined;
  if (!pca) {
    await initialiseHostIfFramed();
    // Nestable: uses Nested App Authentication inside Teams/Outlook/M365 hosts, standard MSAL elsewhere.
    pca = await createNestablePublicClientApplication({
      auth: {
        clientId: config.clientId,
        authority: `https://login.microsoftonline.com/${config.tenantId}`,
        // A bare page that hands the response back (MSAL 5 redirect bridge). Pointing it at the
        // app itself rendered WorkWrapped inside the sign-in popup and never signed in.
        redirectUri: redirectPageUrl(),
      },
      cache: { cacheLocation: "sessionStorage" },
      system: { popupBridgeTimeout: POPUP_TIMEOUT_MS },
    });
    try {
      // Completes a same-tab sign-in when we've just come back from Microsoft.
      const result = await pca.handleRedirectPromise();
      if (result?.account) pca.setActiveAccount(result.account);
    } catch (err) {
      redirectError = err as Error;
    }
  }
  return pca;
}

export async function currentAccount(): Promise<AccountInfo | undefined> {
  const msal = await getMsal();
  return msal?.getActiveAccount() ?? msal?.getAllAccounts()[0];
}

/** Why the last same-tab sign-in didn't complete, in words a person can act on. */
export function signInProblem(): string | undefined {
  if (!redirectError) return undefined;
  const msg = redirectError.message || String(redirectError);
  if (/access_denied|consent/i.test(msg)) return "Sign-in was cancelled or permission wasn't granted. Try again, or ask your Microsoft 365 admin to approve WorkWrapped.";
  return `Microsoft sign-in didn't complete: ${msg}`;
}

export type SignInOutcome = { kind: "signed-in"; account: AccountInfo } | { kind: "redirecting" };

/**
 * Signs in. At the top level the page navigates to Microsoft and comes back to `returnTo`;
 * the promise then never settles, so callers must save any state they need first.
 */
export async function signIn(scopes: string[], opts: { returnTo: string }): Promise<SignInOutcome> {
  const msal = await getMsal();
  if (!msal) throw new Error("Sign-in isn't configured for this deployment. Ask your admin, or try the sample year.");
  redirectError = undefined;
  if (!isFramed()) {
    await msal.loginRedirect({ scopes, prompt: "select_account", redirectStartPage: opts.returnTo });
    return { kind: "redirecting" };
  }
  // A new attempt replaces one the person abandoned (e.g. closed the popup).
  const result = await msal.loginPopup({ scopes, prompt: "select_account", overrideInteractionInProgress: true });
  msal.setActiveAccount(result.account);
  return { kind: "signed-in", account: result.account };
}

const GRAPH = "https://graph.microsoft.com";

/**
 * Delegated Graph permissions WorkWrapped reads with (the Copilot add-on's server builds and this
 * app): a consent link may only ask for these, so a crafted link can't prompt for anything else.
 * ChannelMessage.Read.All is left out: only an administrator can grant it.
 */
export const CONSENTABLE_SCOPES: readonly string[] = [
  "User.Read",
  "MailboxSettings.Read",
  "Mail.ReadBasic",
  "Mail.Read",
  "Calendars.ReadBasic",
  "Calendars.Read",
  "Chat.Read",
  "Files.Read.All",
  "Files.ReadWrite",
  "Tasks.Read",
];

/** The scopes a #/connect link lists ("Mail.ReadBasic Chat.Read"), split into those WorkWrapped uses and the rest. */
export function parseConsentScopes(raw: string | null | undefined): { allowed: string[]; ignored: string[] } {
  const allowed: string[] = [];
  const ignored: string[] = [];
  for (const token of (raw ?? "").split(/[\s,]+/).filter(Boolean)) {
    const bare = token.startsWith(`${GRAPH}/`) ? token.slice(GRAPH.length + 1) : token;
    const known = CONSENTABLE_SCOPES.find((s) => s.toLowerCase() === bare.toLowerCase());
    if (known) {
      if (!allowed.includes(known)) allowed.push(known);
    } else if (!ignored.includes(token)) ignored.push(token);
  }
  return { allowed, ignored };
}

/**
 * Microsoft's own consent screen for exactly these Graph permissions (ported from the agent's
 * grantGraphConsent). Nothing is approved for the person. At the top level the page navigates to
 * Microsoft and comes back to `returnTo` (the promise then never settles); in a frame it's a popup.
 */
export async function grantGraphConsent(scopes: string[], opts: { returnTo: string }): Promise<"redirecting" | "granted"> {
  const msal = await getMsal();
  if (!msal) throw new Error("Sign-in isn't configured for this deployment, so there's nothing to approve here.");
  const graph = scopes.map((s) => (s.includes("://") ? s : `${GRAPH}/${s}`));
  const account = await currentAccount();
  redirectError = undefined;
  if (!isFramed()) {
    await msal.acquireTokenRedirect({ scopes: graph, prompt: "consent", ...(account ? { account } : {}), redirectStartPage: opts.returnTo });
    return "redirecting";
  }
  await msal.acquireTokenPopup({ scopes: graph, prompt: "consent", ...(account ? { account } : {}), overrideInteractionInProgress: true });
  return "granted";
}

export async function signOut(): Promise<void> {
  const msal = await getMsal();
  const account = await currentAccount();
  if (msal && account) await msal.logoutPopup({ account });
}

/** TokenProvider contract shared with @workwrapped/graph and @workwrapped/providers. */
export const browserTokenProvider = {
  async getToken(scopes: string[]): Promise<string> {
    const msal = await getMsal();
    const account = await currentAccount();
    if (!msal || !account) throw new Error(signInProblem() ?? "You're not signed in. Go back and choose “Sign in and generate my Wrapped”.");
    try {
      return (await msal.acquireTokenSilent({ scopes, account })).accessToken;
    } catch (err) {
      // Mid-generation consent (e.g. a newly enabled source): a popup keeps the run in progress.
      if (err instanceof InteractionRequiredAuthError) return (await msal.acquireTokenPopup({ scopes, account, overrideInteractionInProgress: true })).accessToken;
      throw err;
    }
  },
};
