import { describe, expect, it } from "vitest";
import { classifyParticipant, decodeGuestUpn, isNonPersonKind, meAliasMatcher, participantLabel } from "./participants";

const kindOf = (name: string | undefined, email?: string) => classifyParticipant({ name, email }).kind;

describe("classifyParticipant: real-world non-people", () => {
  it.each([
    // App senders, with and without an address
    ["Microsoft Power Automate", "flow-noreply@microsoft.com", "bot"],
    ["Microsoft Power Automate", undefined, "bot"],
    // AI meeting notetaker invited to meetings; its name contains a person's first name, the notetaker rule wins
    ["Fireflies.ai Notetaker Niamh", "fred@fireflies.ai", "bot"],
    ["Fireflies.ai Notetaker Niamh", undefined, "bot"],
    // Brand senders
    ["Fireflies.ai", "hello@fireflies.ai", "organisation"],
    ["Fireflies.ai", undefined, "organisation"],
    ["Microsoft", "microsoft@email.microsoft.com", "organisation"],
    ["Microsoft", undefined, "organisation"],
    ["Loom", "hello@loom.com", "organisation"],
    ["The Loom Team", "team-updates@mail.loom.com", "organisation"],
  ] as const)("%s <%s> -> %s", (name, email, kind) => {
    expect(kindOf(name, email)).toBe(kind);
  });

  it.each([
    "Power Automate",
    "Microsoft Teams",
    "Microsoft Forms",
    "Microsoft Planner",
    "Microsoft Bookings",
    "Microsoft Viva",
    "Microsoft 365",
    "Microsoft Outlook",
    "Microsoft Azure",
    "Microsoft Security",
    "SharePoint Online",
    "OneDrive",
    "Copilot",
    "Workflows",
    "GitHub",
    "Jira",
    "Slack",
    "Zoom",
    "LinkedIn",
    "GitHub Notifications",
    "Jane Doe via Jira",
    "Megan Bowen (via Google Docs)",
  ])("product / app sender %s is not a person", (name) => {
    expect(isNonPersonKind(kindOf(name))).toBe(true);
    expect(isNonPersonKind(kindOf(name, "hello@example.com"))).toBe(true);
  });

  it.each([
    ["Read AI Meeting Assistant", "executiveassistant@read.ai"],
    ["Siobhan Byrne's Notetaker", "assistant@example.com"],
    ["tl;dv Recorder", undefined],
    ["Otter.ai", "otter@otter.ai"],
    ["Fathom", "assistant@fathom.video"],
    ["Fred", "fred@fireflies.ai"],
    ["Zoom AI Companion", undefined],
    ["Gong", "hello@gong.io"],
    [undefined, "notes@meetgeek.ai"],
    ["Transcription Service", undefined],
  ] as const)("meeting / AI notetaker %s <%s> is a bot", (name, email) => {
    expect(isNonPersonKind(kindOf(name, email))).toBe(true);
  });

  it.each([
    ["flow-noreply@microsoft.com"],
    ["msonlineservicesteam@microsoftonline.com"],
    ["azure-noreply@microsoft.com"],
    ["calendar-notification@google.com"],
    ["invites@zoom.us"],
    ["no_reply@email.apple.com"],
    ["noreply2@contoso.com"],
    ["sharepoint@microsoft.com"],
  ])("automated address %s is a bot", (email) => {
    expect(kindOf(undefined, email)).toBe("bot");
  });

  it.each([
    ["Test User", "testuser1@contoso.com"],
    ["Test User", undefined],
    ["Demo Account", "demo.account@contoso.com"],
    [undefined, "demo.account@contoso.com"],
    [undefined, "test@contoso.com"],
    ["Sandbox Admin", undefined],
    ["Dummy", undefined],
    ["Megan Bowen (Test)", "meganb2@contoso.com"],
    ["Megan Bowen Test Account", undefined],
    ["Sample Mailbox", undefined],
  ] as const)("placeholder %s <%s> is a service account", (name, email) => {
    expect(kindOf(name, email)).toBe("service");
  });
});

describe("classifyParticipant: role mailboxes, organisations and test accounts seen in real data", () => {
  it.each([
    // Shared role mailboxes with no person's name on them
    [undefined, "sales@mail.vendor-example.com.tw", "organisation"],
    ["market@qualitywell.example", "market@qualitywell.example", "organisation"],
    ["hello@otherbusiness.example", "hello@otherbusiness.example", "organisation"],
    ["Info", "info@contoso.com", "organisation"],
    ["Contoso Sales", "sales@contoso.com", "organisation"],
    // An organisation or department name
    ["Adult Social Care", "adultsocialcare@council.example", "organisation"],
    ["Contoso Services", "hello@contoso.example", "organisation"],
    ["IT Service Desk", "itdesk@contoso.com", "organisation"],
    // Test accounts described by their role
    ["Expenses Test Employee", "expenses-test-employee@contoso.com", "service"],
    [undefined, "expenses-test-employee@contoso.com", "service"],
    ["Test Manager", "testmanager@contoso.com", "service"],
  ] as const)("%s <%s> is %s", (name, email, kind) => {
    expect(kindOf(name, email)).toBe(kind);
  });

  it.each([
    // A person writing from a role mailbox keeps their name
    ["Jane Hall", "sales@contoso.com"],
    ["Grace Kelly", "hello@gracekelly.ie"],
    // Surnames that merely contain an organisation word
    ["Mark Carey", "mark.carey@contoso.com"],
    ["Ann Boardman", "ann.boardman@contoso.com"],
    ["Ruth Office-Smith", "ruth@contoso.com"],
    // "test" as part of a surname next to a person's first name
    ["Sam Test-Smith", "sam.test-smith@contoso.com"],
  ] as const)("%s <%s> stays a person", (name, email) => {
    expect(kindOf(name, email)).toBe("person");
  });
});

describe("classifyParticipant: real people stay people", () => {
  it("keeps people whose surname is also a role or a bot word, when their address spells their name", () => {
    for (const p of [
      { name: "Pedro Sales", email: "pedro.sales@contoso.com" },
      { name: "Mary Care", email: "mary.care@contoso.com" },
      { name: "Jan Bot", email: "jan.bot@contoso.nl" },
    ]) expect(classifyParticipant(p).kind, `${p.name} <${p.email}>`).toBe("person");
    // Teams and roles that spell themselves are still not people.
    expect(classifyParticipant({ name: "Sales Team", email: "sales.team@contoso.com" }).kind).not.toBe("person");
    expect(classifyParticipant({ name: "Test User", email: "testuser1@contoso.com" }).kind).toBe("service");
  });

  it("keeps real people with bot-like or Irish names as people", () => {
    for (const p of [
      { name: "Seán Ó Briain", email: "sean.obriain@contoso.ie" },
      { name: "Siobhán Mac Giolla Bhríde", email: "siobhan.macgiollabhride@contoso.ie" },
      { name: "Bo Taylor", email: "bo.taylor@contoso.com" },
      { name: "Ann Newsome", email: "newsome@contoso.com" },
      { name: "Jane Doe", email: "jane.doe@microsoft.com" },
    ]) expect(classifyParticipant(p).kind, `${p.name} <${p.email}>`).toBe("person");
  });

  it.each([
    ["Siobhan Byrne", "siobhan.byrne@contoso.com"],
    ["Satya Nadella", "satyan@microsoft.com"],
    // A hyphenated surname that contains "Test" is a surname, not a test account
    ["Sam Test-Smith", "sam.test-smith@contoso.com"],
    ["Adele Vance", "AdeleV@contoso.com"],
    // External person on a .io domain
    ["Priya Shah", "priya@fabrikam.io"],
    ["Priya", "priya@fabrikam.io"],
    // Word boundaries: Contest, Demos (a Greek given name), Sample as a surname, Tester
    ["Ann Contest", "ann.contest@contoso.com"],
    ["Demos Papadopoulos", "demos.p@contoso.gr"],
    ["Joe Sample", "joe.sample@contoso.com"],
    ["Ann Tester", "ann@contoso.com"],
    // Names that share words with products or vendors
    ["Jamie Smith", "jamie@contoso.com"],
    ["Grace Power", "grace.power@contoso.com"],
    ["Power, Liam", "liam.power@contoso.com"],
    ["Slack, Jane", "jane.slack@contoso.com"],
    ["Jane Doe", "jane.doe@gong.io"],
    ["Ai Tanaka", "ai@tanaka.jp"],
    // A one-word name on a personal vanity domain
    ["Aoife", "aoife@aoife.dev"],
    ["Aoife O'Brien", "aoife@aoifeobrien.example"],
    // Teams member without an address
    ["Megan Bowen", undefined],
    ["Nora Allen", "nora.allen@contoso.com"],
    ["Sarah Byrne", "sarah.byrne@microsoft.com"],
  ] as const)("%s <%s> is a person", (name, email) => {
    expect(classifyParticipant({ name, email })).toEqual({ kind: "person", reason: "default" });
  });

  it("keeps existing address rules for bots, services and lists", () => {
    expect(kindOf("Contoso", "noreply@contoso.com")).toBe("bot");
    expect(kindOf("Mail Delivery Subsystem", "MAILER-DAEMON@contoso.com")).toBe("bot");
    expect(kindOf("Backup Service", "svc-backup@contoso.com")).toBe("service");
    expect(kindOf("All Staff", "all-staff@contoso.com")).toBe("group");
    expect(kindOf("Atlas Team", "atlas-team@contoso.com")).toBe("group");
    expect(classifyParticipant({ name: "Workflows", isApplication: true })).toEqual({ kind: "bot", reason: "application-identity" });
  });
});

describe("guest UPNs and address-like names", () => {
  const upn = "obrienaoife9_example.org#ext#@obrienaoife9example.onmicrosoft.com";

  it("decodes guest UPNs case-insensitively and leaves other input alone", () => {
    expect(decodeGuestUpn(upn)).toBe("obrienaoife9@example.org");
    expect(decodeGuestUpn("John_Smith_Fabrikam.com#EXT#@contoso.onmicrosoft.com")).toBe("John_Smith@Fabrikam.com");
    expect(decodeGuestUpn("adelev@contoso.com")).toBe("adelev@contoso.com");
  });

  it("labels a participant with the decoded address, never the raw #EXT# string", () => {
    expect(participantLabel({ name: upn, email: upn })).toBe("obrienaoife9@example.org");
    expect(participantLabel({ email: upn })).toBe("obrienaoife9@example.org");
    expect(participantLabel({ name: "Adele Vance", email: upn })).toBe("Adele Vance");
    expect(participantLabel({ name: "<mailto:aoife.o'brien@otherco.com>" })).toBe("aoife.o'brien@otherco.com");
  });

  it("does not treat an address used as a display name as evidence of a person or a brand", () => {
    expect(kindOf("aoife@otherco.ie", "aoife@otherco.ie")).toBe("person");
    expect(kindOf("noreply@contoso.com")).toBe("bot");
  });
});

describe("meAliasMatcher", () => {
  it("does not mistake a colleague who shares your name for you", () => {
    const isMe = meAliasMatcher({ id: "me", displayName: "Aoife Byrne", firstName: "Aoife", mail: "aoife.byrne@contoso.com", homeDomains: ["contoso.com"] });
    // A namesake in your own organisation has their own address there.
    expect(isMe({ id: "other", name: "Aoife Byrne", email: "aoife.byrne2@contoso.com" })).toBe(false);
    expect(isMe({ name: "aoife.byrne2@contoso.com", email: "aoife.byrne2@contoso.com" })).toBe(false);
    // Your own accounts elsewhere, or a name with no address, still count as you.
    expect(isMe({ name: "Aoife Byrne", email: "aoife.b@example.org" })).toBe(true);
    expect(isMe({ id: "guest", name: "Aoife Byrne" })).toBe(true);
    expect(isMe({ name: "aoife.byrne@contoso.com", email: "aoife.byrne@contoso.com" })).toBe(true);
  });

  const user = { id: "aad-aoife", displayName: "Aoife O'Brien", firstName: "Aoife", mail: "aoife@aoifeobrien.example" };
  const isMe = meAliasMatcher(user);
  const upn = "obrienaoife9_example.org#ext#@obrienaoife9example.onmicrosoft.com";

  it("recognises your guest identity, personal mail and other work mail by first name + surname", () => {
    expect(isMe({ name: upn, email: upn })).toBe(true);
    expect(isMe({ email: upn })).toBe(true);
    expect(isMe({ email: "obrienaoife9@example.org" })).toBe(true);
    expect(isMe({ name: "aoife.obrien@otherco.com", email: "aoife.obrien@otherco.com" })).toBe(true);
    expect(isMe({ name: "obrienaoife9", email: "obrienaoife9@example.org" })).toBe(true);
    expect(isMe({ name: "aoife.o'brien@otherco.com", email: "aoife.o'brien@otherco.com" })).toBe(true);
  });

  it("does not match on first name alone, on a different surname, or when a real display name says otherwise", () => {
    expect(isMe({ name: "aoife@otherco.ie", email: "aoife@otherco.ie" })).toBe(false);
    expect(isMe({ email: "siobhan.obrien@contoso.com" })).toBe(false);
    expect(isMe({ email: "william.grady@contoso.com" })).toBe(false);
    expect(isMe({ name: "Aoife Murphy", email: "aoife.obrien@otherco.com" })).toBe(false);
  });

  it("matches id, mail, aliases and your full display name", () => {
    expect(isMe({ id: "aad-aoife" })).toBe(true);
    expect(isMe({ email: "AOIFE@aoifeobrien.example" })).toBe(true);
    expect(isMe({ name: "Aoife O’Brien", email: "someone@example.org" })).toBe(true);
    expect(isMe({ name: "Aoife" })).toBe(false);
    const withAliases = meAliasMatcher({ ...user, aliases: ["aoife@otherco.ie"] });
    expect(withAliases({ name: "aoife@otherco.ie", email: "aoife@otherco.ie" })).toBe(true);
    expect(withAliases({ name: "Aoife", email: "Aoife@OtherCo.ie" })).toBe(true);
  });

  it("treats plus-addressed copies of your mailbox as you", () => {
    expect(isMe({ name: "aoife+support@aoifeobrien.example", email: "aoife+support@aoifeobrien.example" })).toBe(true);
    expect(isMe({ email: "Aoife+Billing@AoifeOBrien.example" })).toBe(true);
    expect(isMe({ email: "someone+aoife@aoifeobrien.example" })).toBe(false);
  });

  it("handles 'Surname, First' display names and needs three letters of each", () => {
    expect(meAliasMatcher({ id: "x", displayName: "O'Brien, Aoife", firstName: "Aoife" })({ email: "aoifeobrien@example.org" })).toBe(true);
    expect(meAliasMatcher({ id: "x", displayName: "Al Li", firstName: "Al" })({ email: "al.li@example.org" })).toBe(false);
  });
});
