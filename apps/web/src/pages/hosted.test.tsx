// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { config } from "../lib/config";
import { App } from "../App";
import { Landing } from "./Landing";

const original = { ...config };
const ADD = "https://login.microsoftonline.com/organizations/v2.0/adminconsent?client_id=11111111-2222-3333-4444-555555555555";

function hosted() {
  Object.assign(config, {
    clientId: "11111111-2222-3333-4444-555555555555",
    tenantId: "organizations",
    hosted: true,
    operatorName: "Example Operator",
    operatorContactUrl: "https://operator.example/contact",
    addToOrganisationUrl: ADD,
  });
}

beforeAll(() => {
  window.scrollTo = () => {}; // not implemented in jsdom
});
beforeEach(() => Object.assign(config, original));
afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("the landing page of the hosted service", () => {
  it("shows admins how to add WorkWrapped to their organisation, with the consent link", () => {
    hosted();
    render(<Landing />);
    const section = screen.getByRole("region", { name: "For admins: add WorkWrapped to your organisation" });
    expect(within(section).getByRole("link", { name: "Add WorkWrapped to your organisation" }).getAttribute("href")).toBe(ADD);
  });

  it("names the operator at the foot of the page, with privacy, terms and contact links", () => {
    hosted();
    render(<Landing />);
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain("Run by Example Operator");
    expect(within(footer).getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("privacy.html");
    expect(within(footer).getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("terms.html");
    expect(within(footer).getByRole("link", { name: "Contact Example Operator" }).getAttribute("href")).toBe("https://operator.example/contact");
  });

  it("shows neither in an organisation's own deployment", () => {
    Object.assign(config, { clientId: "11111111-2222-3333-4444-555555555555", operatorName: "Example Operator", addToOrganisationUrl: ADD });
    render(<Landing />);
    expect(screen.queryByRole("region", { name: /For admins/ })).toBeNull();
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(document.body.textContent).not.toContain("Example Operator");
  });
});

describe("#/added (where the admin consent link comes back)", () => {
  it("says WorkWrapped is now available to the organisation and offers the Teams package", async () => {
    hosted();
    window.location.hash = "#/added";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "WorkWrapped is now available to your organisation" }, { timeout: 15000 })).toBeTruthy();
    const pkg = screen.getByRole("link", { name: "Download the Teams app package" });
    expect(pkg.getAttribute("href")).toBe("teams-app.zip");
    expect(pkg.hasAttribute("download")).toBe(true);
  });

  it("says nothing was added when Microsoft's consent page came back with an error", async () => {
    hosted();
    window.location.hash = "#/added?error=access_denied";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "WorkWrapped wasn't added" }, { timeout: 15000 })).toBeTruthy();
    expect(document.body.textContent).toContain("access_denied");
    expect(screen.queryByText(/now available/)).toBeNull();
  });
});
