import { z } from "zod";
import { FileLocation, IsoDate, IsoDateTime, MonthKey, SourceType } from "./records";
import { FileFamily } from "./files";
import { ConfidenceState, EventType, Provenance } from "./ledger";

/**
 * Wrapped scene contracts. The story planner (@workwrapped/story) maps a report to an
 * ordered list of slides; the presentation engine (@workwrapped/wrapped-ui) renders them.
 * Every processing mode uses exactly the same scene contracts and renderer.
 */

export const PaletteId = z.enum([
  "ember", // deep purple with glowing orange typography
  "voltage", // electric blue gradients
  "lime", // lime-green geometric
  "mono", // high-contrast monochrome
  "coral", // coral and pink animated shapes
  "aurora", // teal/violet
  "sunrise", // amber/rose
  "midnight", // navy with cyan
]);
export type PaletteId = z.infer<typeof PaletteId>;

const Footnote = z.string().optional();
const Ref = z.object({ id: z.string(), name: z.string() });

const base = {
  id: z.string(),
  order: z.number().int().nonnegative(),
  palette: PaletteId,
  kicker: z.string().optional(),
  headline: z.string(),
  /** "How we counted" / definition text. */
  footnote: Footnote,
  evidenceIds: z.array(z.string()).default([]),
  provenance: z.array(Provenance).default(["deterministic"]),
  /** Whether the user may include this slide in a share/export. */
  shareable: z.boolean().default(true),
};

const MomentItem = z.object({
  eventId: z.string(),
  date: IsoDateTime,
  title: z.string(),
  detail: z.string().optional(),
  type: EventType,
  confidence: ConfidenceState,
  projectName: z.string().optional(),
});

export const IntroSlide = z.object({
  ...base,
  scene: z.literal("intro"),
  data: z.object({
    firstName: z.string(),
    periodLabel: z.string(),
    tagline: z.string(),
    /** Year written in the day grid (the period's end year). */
    year: z.string().optional(),
    /** Where the story was built: in the person's browser ("device", the default when absent) or by the Copilot add-on ("server"). */
    builtOn: z.enum(["device", "server"]).optional(),
  }),
});

export const YearInMotionSlide = z.object({
  ...base,
  scene: z.literal("year-in-motion"),
  data: z.object({
    total: z.number(),
    unitLabel: z.string(),
    breakdown: z.array(z.object({ label: z.string(), value: z.number(), source: SourceType })),
    comparison: z.string().optional(),
  }),
});

export const MeetingMarathonSlide = z.object({
  ...base,
  scene: z.literal("meeting-marathon"),
  data: z.object({
    hours: z.number(),
    meetings: z.number(),
    recurringSeries: z.number(),
    comparison: z.object({ label: z.string(), value: z.number(), unit: z.string() }),
  }),
});

export const RhythmSlide = z.object({
  ...base,
  scene: z.literal("rhythm"),
  data: z.object({
    metricLabel: z.string(),
    months: z.array(z.object({ month: MonthKey, label: z.string(), value: z.number() })),
    peak: z.object({ month: MonthKey, label: z.string(), value: z.number() }),
    weekdays: z.array(z.object({ day: z.number().int().min(0).max(6), label: z.string(), value: z.number() })),
    peakWeekday: z.string(),
  }),
});

const FileCount = z.number().int().nonnegative();

export const FilesSlide = z.object({
  ...base,
  scene: z.literal("files"),
  data: z.object({
    /** Files you created or edited (`files.touched`). */
    total: FileCount,
    /** How to qualify the number: "lower-bound" reads "455+", "estimate" reads "~455". */
    bound: z.enum(["exact", "lower-bound", "estimate"]),
    /** File families by count, largest first. Zero counts are left out. */
    families: z.array(z.object({ family: FileFamily, label: z.string(), value: FileCount })),
    /** Where the files lived, largest first. Zero counts are left out. */
    locations: z.array(z.object({ location: FileLocation, label: z.string(), value: FileCount })),
    /** Busiest month for files, when files were active in at least 3 months. */
    peakMonth: z.object({ month: MonthKey, label: z.string(), value: FileCount }).optional(),
    /** Up to three short planner-written facts (two, plus one about AI-made files when present). Never file names. */
    facts: z.array(z.string()).max(3),
  }),
});

export const CircleSlide = z.object({
  ...base,
  scene: z.literal("circle"),
  data: z.object({
    collaboratorCount: z.number(),
    nodes: z.array(z.object({ id: z.string(), label: z.string(), weight: z.number(), communityId: z.string().optional() })),
    edges: z.array(z.object({ source: z.string(), target: z.string(), weight: z.number() })),
    communities: z.array(z.object({ id: z.string(), label: z.string(), size: z.number() })),
  }),
});

export const ConnectionsSlide = z.object({
  ...base,
  scene: z.literal("connections"),
  data: z.object({
    people: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        interactions: z.number(),
        activeMonths: z.number(),
        channels: z.object({ mail: z.number(), chat: z.number(), meetings: z.number() }),
        since: MonthKey,
      }),
    ),
  }),
});

export const NewConnectionsSlide = z.object({
  ...base,
  scene: z.literal("new-connections"),
  data: z.object({ count: z.number(), people: z.array(z.object({ id: z.string(), name: z.string(), firstMonth: MonthKey, interactions: z.number() })) }),
});

export const TopProjectsSlide = z.object({
  ...base,
  scene: z.literal("top-projects"),
  data: z.object({ projects: z.array(z.object({ id: z.string(), name: z.string(), share: z.number(), activity: z.number(), inferred: z.boolean(), months: z.number() })) }),
});

export const BiggestProjectSlide = z.object({
  ...base,
  scene: z.literal("biggest-project"),
  data: z.object({
    project: Ref,
    story: z.string(),
    monthsActive: z.number(),
    peakMonth: z.string(),
    collaborators: z.number(),
    milestones: z.array(z.object({ date: IsoDateTime, title: z.string() })),
    keywords: z.array(z.string()),
  }),
});

export const ProjectJourneySlide = z.object({
  ...base,
  scene: z.literal("project-journey"),
  data: z.object({ months: z.array(MonthKey), series: z.array(z.object({ projectId: z.string(), name: z.string(), values: z.array(z.number()) })) }),
});

export const StandoutMomentsSlide = z.object({ ...base, scene: z.literal("standout-moments"), data: z.object({ moments: z.array(MomentItem) }) });
export const ProblemsSolvedSlide = z.object({ ...base, scene: z.literal("problems-solved"), data: z.object({ items: z.array(MomentItem) }) });

export const ImpactSlide = z.object({
  ...base,
  scene: z.literal("impact"),
  data: z.object({
    items: z.array(MomentItem.extend({ headline: z.string(), quantity: z.object({ value: z.number(), unit: z.string(), text: z.string() }).optional() })),
  }),
});

export const RecognitionSlide = z.object({
  ...base,
  scene: z.literal("recognition"),
  data: z.object({ items: z.array(MomentItem.extend({ quote: z.string().optional(), from: z.string().optional() })) }),
});

export const ThemesSlide = z.object({
  ...base,
  scene: z.literal("themes"),
  data: z.object({ themes: z.array(z.object({ id: z.string(), label: z.string(), weight: z.number(), trend: z.enum(["rising", "steady", "fading", "seasonal"]) })) }),
});

export const GrowthSlide = z.object({ ...base, scene: z.literal("growth"), data: z.object({ items: z.array(MomentItem) }) });

export const UnexpectedSlide = z.object({
  ...base,
  scene: z.literal("unexpected"),
  data: z.object({ moment: MomentItem, whyInteresting: z.string() }),
});

export const WorkStyleSlide = z.object({
  ...base,
  scene: z.literal("work-style"),
  data: z.object({ archetypeId: z.string(), label: z.string(), description: z.string(), basis: z.array(z.string()) }),
});

export const MilestonesTimelineSlide = z.object({
  ...base,
  scene: z.literal("milestones-timeline"),
  data: z.object({
    entries: z.array(z.object({ date: IsoDateTime, label: z.string(), kind: z.string(), refId: z.string().optional() })),
    /** The story's period, so the line covers it (absent on slides saved before periods were carried). */
    start: IsoDate.optional(),
    end: IsoDate.optional(),
  }),
});

export const DefiningAchievementSlide = z.object({
  ...base,
  scene: z.literal("defining-achievement"),
  data: z.object({
    moment: MomentItem,
    headline: z.string(),
    story: z.string(),
    /** Other eligible events the user can choose instead. */
    alternatives: z.array(z.object({ eventId: z.string(), title: z.string() })),
  }),
});

export const LookingAheadSlide = z.object({ ...base, scene: z.literal("looking-ahead"), data: z.object({ suggestions: z.array(z.string()) }) });

export const SummarySlide = z.object({
  ...base,
  scene: z.literal("summary"),
  data: z.object({
    firstName: z.string(),
    periodLabel: z.string(),
    /** Year written in the day grid (the period's end year). */
    year: z.string().optional(),
    stats: z.array(z.object({ label: z.string(), value: z.string() })),
    topProjects: z.array(z.string()),
    topThemes: z.array(z.string()),
    topCollaborators: z.array(z.string()),
    archetype: z.string().optional(),
    definingAchievement: z.string().optional(),
  }),
});

export const ShareSlide = z.object({
  ...base,
  scene: z.literal("share"),
  data: z.object({ options: z.array(z.object({ slideId: z.string(), label: z.string(), defaultSelected: z.boolean() })) }),
});

export const WrappedSlide = z.discriminatedUnion("scene", [
  IntroSlide,
  YearInMotionSlide,
  MeetingMarathonSlide,
  RhythmSlide,
  FilesSlide,
  CircleSlide,
  ConnectionsSlide,
  NewConnectionsSlide,
  TopProjectsSlide,
  BiggestProjectSlide,
  ProjectJourneySlide,
  StandoutMomentsSlide,
  ProblemsSolvedSlide,
  ImpactSlide,
  RecognitionSlide,
  ThemesSlide,
  GrowthSlide,
  UnexpectedSlide,
  WorkStyleSlide,
  MilestonesTimelineSlide,
  DefiningAchievementSlide,
  LookingAheadSlide,
  SummarySlide,
  ShareSlide,
]);
export type WrappedSlide = z.infer<typeof WrappedSlide>;
export type SceneKind = WrappedSlide["scene"];
export type SlideOf<K extends SceneKind> = Extract<WrappedSlide, { scene: K }>;

export const SCENE_ORDER: SceneKind[] = [
  "intro",
  "year-in-motion",
  "meeting-marathon",
  "rhythm",
  "files",
  "circle",
  "connections",
  "new-connections",
  "top-projects",
  "biggest-project",
  "project-journey",
  "standout-moments",
  "problems-solved",
  "impact",
  "recognition",
  "themes",
  "growth",
  "unexpected",
  "work-style",
  "milestones-timeline",
  "defining-achievement",
  "looking-ahead",
  "summary",
  "share",
];
