import type { CSSProperties, JSX } from "react";
import { MotionConfig } from "motion/react";
import type { SceneKind, WrappedSlide } from "@workwrapped/schema";
import { useReducedMotionPref } from "./context";
import { paletteVars } from "./palettes";
import { Backdrop } from "./components/Backdrop";
import { ProvenanceBadges, SceneFoot } from "./components/Honesty";
import { provenanceBadges } from "./lib/format";
import { cx } from "./lib/cx";
import type { SceneProps } from "./scenes/types";
import { IntroScene } from "./scenes/IntroScene";
import { YearInMotionScene } from "./scenes/YearInMotionScene";
import { MeetingMarathonScene } from "./scenes/MeetingMarathonScene";
import { RhythmScene } from "./scenes/RhythmScene";
import { FilesScene } from "./scenes/FilesScene";
import { CircleScene } from "./scenes/CircleScene";
import { ConnectionsScene } from "./scenes/ConnectionsScene";
import { NewConnectionsScene } from "./scenes/NewConnectionsScene";
import { TopProjectsScene } from "./scenes/TopProjectsScene";
import { BiggestProjectScene } from "./scenes/BiggestProjectScene";
import { ProjectJourneyScene } from "./scenes/ProjectJourneyScene";
import { StandoutMomentsScene } from "./scenes/StandoutMomentsScene";
import { ProblemsSolvedScene } from "./scenes/ProblemsSolvedScene";
import { ImpactScene } from "./scenes/ImpactScene";
import { RecognitionScene } from "./scenes/RecognitionScene";
import { ThemesScene } from "./scenes/ThemesScene";
import { GrowthScene } from "./scenes/GrowthScene";
import { UnexpectedScene } from "./scenes/UnexpectedScene";
import { WorkStyleScene } from "./scenes/WorkStyleScene";
import { MilestonesTimelineScene } from "./scenes/MilestonesTimelineScene";
import { DefiningAchievementScene } from "./scenes/DefiningAchievementScene";
import { LookingAheadScene } from "./scenes/LookingAheadScene";
import { SummaryScene } from "./scenes/SummaryScene";
import { ShareScene } from "./scenes/ShareScene";

type SceneComponents = { [K in SceneKind]: (props: SceneProps<K>) => JSX.Element };

export const SCENES: SceneComponents = {
  intro: IntroScene,
  "year-in-motion": YearInMotionScene,
  "meeting-marathon": MeetingMarathonScene,
  rhythm: RhythmScene,
  files: FilesScene,
  circle: CircleScene,
  connections: ConnectionsScene,
  "new-connections": NewConnectionsScene,
  "top-projects": TopProjectsScene,
  "biggest-project": BiggestProjectScene,
  "project-journey": ProjectJourneyScene,
  "standout-moments": StandoutMomentsScene,
  "problems-solved": ProblemsSolvedScene,
  impact: ImpactScene,
  recognition: RecognitionScene,
  themes: ThemesScene,
  growth: GrowthScene,
  unexpected: UnexpectedScene,
  "work-style": WorkStyleScene,
  "milestones-timeline": MilestonesTimelineScene,
  "defining-achievement": DefiningAchievementScene,
  "looking-ahead": LookingAheadScene,
  summary: SummaryScene,
  share: ShareScene,
};

export interface SceneRendererProps {
  slide: WrappedSlide;
  /** When true the scene plays its entrance choreography; when false it renders its final frame. */
  active: boolean;
  reducedMotion?: boolean;
}

/**
 * Render one slide as a full-bleed scene. Works on its own (thumbnails, exports, tests)
 * or inside WrappedPlayer, which supplies callbacks through context.
 */
export function SceneRenderer({ slide, active, reducedMotion }: SceneRendererProps): JSX.Element {
  const reduced = useReducedMotionPref(reducedMotion);
  const anim = active && !reduced;
  const Scene = SCENES[slide.scene] as (p: SceneProps<SceneKind>) => JSX.Element;
  return (
    <MotionConfig reducedMotion={reduced ? "always" : "never"}>
      <section
        className={cx("ww-scene", `ww-scene--${slide.scene}`, `ww-pal-${slide.palette}`, anim && "ww-scene--anim", reduced && "ww-scene--reduced", provenanceBadges(slide.provenance).length > 0 && "ww-scene--badged")}
        style={paletteVars(slide.palette) as CSSProperties}
        data-scene={slide.scene}
        data-slide-id={slide.id}
        aria-roledescription="slide"
        aria-label={slide.headline}
      >
        <Backdrop palette={slide.palette} seed={slide.id} />
        <div className="ww-scene__body">{Scene ? <Scene slide={slide} anim={anim} reduced={reduced} active={active} /> : <p className="ww-scene__missing">{slide.headline}</p>}</div>
        <ProvenanceBadges slide={slide} />
        <SceneFoot slide={slide} />
      </section>
    </MotionConfig>
  );
}
