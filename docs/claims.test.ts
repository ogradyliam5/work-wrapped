import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const readme = read("../README.md");
const rollout = read("./rollout-kit.md");
const status = read("./status.md");
const deployment = read("./deployment.md");
const mcpApps = read("./mcp-apps.md");

/**
 * Claims a data protection officer or an admin would hold us to. The README is shared publicly, so it
 * must not promise more than the product does.
 */
describe("public claims", () => {
  it("never promises that IT or admins can't reach a story; OneDrive copies follow the organisation's compliance tools", () => {
    for (const [name, text] of [["README", readme], ["rollout kit", rollout]] as const) {
      expect(text, name).not.toMatch(/IT included|including IT|Admins can't see stories|Controlled by the person/i);
    }
    expect(readme).toMatch(/compliance tools/i);
    expect(rollout).toMatch(/compliance tools|retention policies/i);
  });

  it("points the Deploy to Azure button at infra/portal.json (never main.json), explains the Cloud Shell Entra step, and sends tier changes to Redeploy or the script", () => {
    expect(readme).not.toMatch(/nothing is lost, because/i);
    expect(readme).toMatch(/aka\.ms\/deploytoazurebutton/);
    expect(readme).toMatch(/infra%2Fportal\.json/);
    expect(readme).not.toMatch(/infra%2Fmain\.json/);
    expect(deployment).toMatch(/infra%2Fportal\.json/);
    expect(deployment).not.toMatch(/infra%2Fmain\.json/);
    expect(readme).toMatch(/nextStepCommand/);
    expect(readme).toMatch(/Redeploy/);
    expect(deployment).toMatch(/Verified as not working in the Azure portal/i);
    expect(status).toMatch(/Azure portal custom deployments cannot run Microsoft Graph Bicep extension resources/i);
  });

  it("tells the admin Cloud Shell asks them to sign in once more, and why", () => {
    expect(readme).toMatch(/sign in once more/i);
    expect(deployment).toMatch(/sign in once more/i);
    expect(deployment).toMatch(/cloudShellID|automatic sign-in/i);
    expect(deployment).not.toMatch(/whereas Azure CLI \/ Cloud Shell with the same account\s+succeeds/);
    expect(status).toMatch(/Cloud Shell's automatic sign-in/i);
  });

  it("points to the full list of untried parts instead of counting them", () => {
    expect(readme).not.toMatch(/Two parts haven't yet been tried/i);
    expect(readme).toMatch(/docs\/deployment\.md#not-yet-verified-in-a-real-tenant/);
  });

  it("lists every UNVERIFIED item from status.md in the deployment guide too", () => {
    expect(deployment).toMatch(/\$count/);
    expect(deployment).toMatch(/widget origin/i);
    expect(status).toMatch(/deployment\.md#not-yet-verified-in-a-real-tenant/);
  });

  it("says App Service fetches the release package again on every start, so immutable releases are recommended, and the az webapp deploy fallback pins a copy", () => {
    const pkg = deployment.slice(deployment.indexOf("### Where the app's package comes from"));
    expect(pkg).toMatch(/every time the app starts/i);
    expect(pkg).toMatch(/immutable releases/i);
    expect(pkg).toMatch(/az webapp deploy[\s\S]*pins? a copy|pins? a copy[\s\S]*az webapp deploy/i);
  });

  it("says posting to Teams, Viva Engage or LinkedIn is done by the person, with no extra permission", () => {
    const row = readme.split("\n").find((l) => l.includes("docs/images/share.png"))!;
    expect(row).toMatch(/Teams/);
    expect(row).toMatch(/Viva Engage/);
    expect(row).toMatch(/LinkedIn/);
    expect(row).toMatch(/never posts/i);
    expect(row).toMatch(/no extra permission/i);
    expect(status).toMatch(/Share to Teams/);
  });

  it("tells admins to upload the Teams app again after the Copilot step and check Agents", () => {
    const copilot = readme.slice(readme.indexOf("## Copilot add-on"));
    expect(copilot).toMatch(/teams-app\.zip/);
    expect(copilot).toMatch(/\*\*Agents\*\*/);
  });

  it("says what the Copilot agent is, where it lives and that Copilot Studio isn't involved", () => {
    const copilot = readme.slice(readme.indexOf("## Copilot add-on"), readme.indexOf("## Deploy to your organisation"));
    expect(copilot).toMatch(/declarative agent/i);
    expect(copilot).toMatch(/not (built in|made with|a) Copilot Studio|Copilot Studio isn't (used|involved)/i);
    expect(copilot).toMatch(/\/mcp/);
    expect(copilot).toMatch(/no AI model of its own/i);
    expect(copilot).toMatch(/Teams Developer Portal/);
  });

  it("doesn't present Copilot Studio as a supported host", () => {
    expect(mcpApps).not.toMatch(/Copilot Studio/);
  });

  it("states which currency the prices are in", () => {
    expect(readme).toMatch(/US dollars/);
  });
});
