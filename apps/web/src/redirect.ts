import { broadcastResponseToMainFrame } from "@azure/msal-browser/redirect-bridge";

/**
 * MSAL 5 popups and silent iframes wait for the sign-in response on a BroadcastChannel; this
 * page posts it there and closes. Opened directly (no response in the URL), it goes home.
 */
broadcastResponseToMainFrame().catch(() => window.location.replace("./"));
