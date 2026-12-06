import type { SlideOf, SceneKind, UserPreferences, WrappedReport, WrappedSlide } from "@workwrapped/schema";

/** Anything the planner can read: a full report, or one whose slides are not planned yet. */
export type ReportInput = Omit<WrappedReport, "slides"> | WrappedReport;
export type StoryReport = Omit<WrappedReport, "slides">;

export interface PlanOptions {
  /** Upper bound on the number of scenes. intro, summary and share are always kept. */
  maxScenes?: number;
  preferences?: Partial<UserPreferences>;
}

export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A slide before id, order and palette are assigned. */
export type SlideDraft = DistributiveOmit<WrappedSlide, "id" | "order" | "palette">;
export type DraftOf<K extends SceneKind> = Omit<SlideOf<K>, "id" | "order" | "palette">;

export type MomentItem = SlideOf<"standout-moments">["data"]["moments"][number];
export type SummaryStat = SlideOf<"summary">["data"]["stats"][number];
export type ShareOption = SlideOf<"share">["data"]["options"][number];
