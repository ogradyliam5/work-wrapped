import type { Person, PersonKind } from "@workwrapped/schema";

/** Entirely fictional cast. Contoso / Fabrikam / Northwind are Microsoft's fictional companies. */
export interface CastMember {
  key: string;
  name: string;
  email: string;
  kind: PersonKind;
  team: string;
  external?: boolean;
}

const c = (key: string, name: string, team: string, email?: string, kind: PersonKind = "person", external = false): CastMember => ({
  key,
  name,
  team,
  kind,
  external,
  email:
    email ??
    `${name
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z ]/g, "")
      .split(" ")
      .join(".")}@contoso.com`,
});

export const ME: CastMember = c("me", "Niamh Kelly", "architecture");

export const CAST: CastMember[] = [
  // Leadership & architecture
  c("declan", "Declan Murphy", "architecture"),
  c("grace", "Grace O'Neill", "leadership"),
  c("david", "David Chen", "architecture"),
  c("maeve", "Maeve Dunne", "architecture"),
  // Atlas (customer portal re-platform)
  c("sarah", "Sarah Byrne", "atlas"),
  c("tomas", "Tomás Walsh", "atlas"),
  c("priya", "Priya Nair", "atlas"),
  c("ciaran", "Ciarán Doyle", "atlas"),
  c("emma", "Emma Fitzgerald", "atlas"),
  c("oisin", "Oisín Ryan", "atlas"),
  // Data platform migration
  c("aisling", "Aisling Kennedy", "data"),
  c("marco", "Marco Rossi", "data"),
  c("fiona", "Fiona Gallagher", "data"),
  c("rajesh", "Rajesh Iyer", "data"),
  c("lena", "Lena Hoffmann", "data"),
  // Copilot pilot (new collaborators from August)
  c("sinead", "Sinéad Quinn", "copilot"),
  c("jamal", "Jamal Ahmed", "copilot"),
  c("hannah", "Hannah Lee", "copilot"),
  c("patrick", "Patrick Brennan", "copilot"),
  // Procurement / finance / ops
  c("orla", "Orla Nolan", "procurement"),
  c("kevin", "Kevin Burke", "finance"),
  c("niall", "Niall Hughes", "operations"),
  c("roisin", "Róisín Keane", "operations"),
  // Wider colleagues
  c("ben", "Ben Carter", "engineering"),
  c("chloe", "Chloe Martin", "engineering"),
  c("adam", "Adam Novak", "engineering"),
  c("yuki", "Yuki Tanaka", "design"),
  c("conor", "Conor Daly", "security"),
  c("eimear", "Eimear Walsh", "hr"),
  c("luke", "Luke Foley", "sales"),
  // External
  c("anna", "Anna Schmidt", "fabrikam", "anna.schmidt@fabrikam.com", "person", true),
  c("luis", "Luis García", "fabrikam", "luis.garcia@fabrikam.com", "person", true),
  c("tom", "Tom Baker", "northwind", "tom.baker@northwindtraders.com", "person", true),
  c("mei", "Mei Lin", "northwind", "mei.lin@northwindtraders.com", "person", true),
  // Bots, services and distribution lists
  c("noreply", "Contoso IT", "system", "noreply@contoso.com", "bot"),
  c("devops", "Azure DevOps", "system", "azuredevops@notifications.contoso.com", "bot"),
  c("certs", "Certification Team", "system", "no-reply@certifications.example", "bot", true),
  c("learning", "Contoso Learning", "system", "learning-noreply@contoso.com", "bot"),
  c("allstaff", "All Staff", "system", "all-staff@contoso.com", "group"),
  c("guild", "Architecture Guild", "system", "architecture-guild@contoso.com", "group"),
  c("newsletter", "Contoso News", "system", "newsletter@contoso.com", "service"),
];

export const byKey = new Map(CAST.map((m) => [m.key, m] as const));
byKey.set("me", ME);

export function person(key: string): Person {
  const m = byKey.get(key);
  if (!m) throw new Error(`Unknown cast member ${key}`);
  return { id: `aad-${m.key}`, email: m.email, name: m.name, kind: m.kind, ...(m.key === "me" ? { isMe: true } : {}) };
}

export const TEAM = (team: string) => CAST.filter((m) => m.team === team).map((m) => m.key);
