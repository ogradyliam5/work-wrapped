import { UserPreferences } from "@workwrapped/schema";

/**
 * Default preferences, filled in by the schema. Kept apart from config.ts so the landing page
 * doesn't download zod and the schema package.
 */
export function defaultPreferences(userId = "me"): UserPreferences {
  return UserPreferences.parse({ userId });
}
