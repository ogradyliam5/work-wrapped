import { PublicClientApplication, type AccountInfo } from "@azure/msal-node";
import { analyse } from "@workwrapped/analytics";
import { acquireDataset, resolveUser, scopesFor } from "@workwrapped/graph";
import { UserPreferences, type ReportingPeriod, type WrappedReport } from "@workwrapped/schema";

/**
 * Headless generation for the signed-in user only (device-code flow, delegated permissions).
 * The token cache stays in memory for this process; nothing is written to disk but the report.
 */
export async function runGraphGeneration(opts: { clientId: string; tenant: string; period: ReportingPeriod; metadataOnly: boolean }): Promise<WrappedReport> {
  const preferences = UserPreferences.parse({ userId: "me", contentAccess: opts.metadataOnly ? "metadata-only" : "metadata-and-snippets" });
  const scopes = scopesFor(preferences);
  const pca = new PublicClientApplication({ auth: { clientId: opts.clientId, authority: `https://login.microsoftonline.com/${opts.tenant}` } });
  let account: AccountInfo | null = null;
  const tokenProvider = {
    async getToken(requested: string[]) {
      if (account) {
        try {
          return (await pca.acquireTokenSilent({ account, scopes: requested })).accessToken;
        } catch {
          /* fall through to device code */
        }
      }
      const result = await pca.acquireTokenByDeviceCode({ scopes: requested.length ? requested : scopes, deviceCodeCallback: (r) => console.log(r.message) });
      if (!result) throw new Error("Sign-in was cancelled");
      account = result.account;
      return result.accessToken;
    },
  };
  await tokenProvider.getToken(scopes);
  const user = await resolveUser(tokenProvider);
  console.log(`Signed in as ${user.displayName}. Reading ${opts.period.start} to ${opts.period.end}…`);
  const { dataset } = await acquireDataset({
    tokenProvider,
    user,
    period: { ...opts.period, timeZone: user.timeZone || opts.period.timeZone },
    preferences,
    onProgress: (p: { message?: string }) => p.message && process.stdout.write(`\r${p.message.padEnd(70)}`),
  });
  console.log();
  return analyse(dataset, { preferences });
}
