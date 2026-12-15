export const motionDurations = {
  feedbackEnter: 220,
  feedbackExit: 180,
  sentStar: 220,
  pulseIn: 150,
  pulseOut: 240,
  progress: 220,
  indeterminate: 850,
} as const;

export const motionScales = {
  celebration: 1.09,
  sentStar: 0.9,
} as const;

/** Use zero-duration transitions for explicitly reduced-motion content. */
export function motionDuration(duration: number, reducedMotion: boolean) {
  return reducedMotion ? 0 : duration;
}
