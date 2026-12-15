// Keep the public surface lazy: importing durations must not construct an
// unrelated Reanimated transition in a platform or test stub.
export { motionEasing } from './easing';
export { systemReduceMotion } from './reduced-motion';
export { motionDuration, motionDurations, motionScales } from './tokens';
