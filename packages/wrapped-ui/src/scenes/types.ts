import type { SceneKind, SlideOf } from "@workwrapped/schema";

export interface SceneProps<K extends SceneKind> {
  slide: SlideOf<K>;
  /** True when the entrance choreography should play (active and motion allowed). */
  anim: boolean;
  /** Reduced motion: no transforms, counters at final values, ambient loops off. */
  reduced: boolean;
  active: boolean;
}
