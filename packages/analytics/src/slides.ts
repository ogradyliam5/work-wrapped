import type { UserPreferences, WrappedReport, WrappedSlide } from "@workwrapped/schema";
import { planSlides } from "@workwrapped/story";

export type SlidePlanner = (report: Omit<WrappedReport, "slides">) => WrappedSlide[];

/** Plan slides with the story package (or an override). A planner failure never fails the analysis. */
export function safePlanSlides(report: Omit<WrappedReport, "slides">, override?: SlidePlanner, preferences?: Partial<UserPreferences>): WrappedSlide[] {
  try {
    return override ? override(report) : planSlides(report, preferences ? { preferences } : {});
  } catch {
    return [];
  }
}
