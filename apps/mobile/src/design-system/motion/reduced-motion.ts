import { ReduceMotion } from 'react-native-reanimated';

/** Shared Reanimated setting for animations that should respect system preferences. */
export function systemReduceMotion() {
  return ReduceMotion.System;
}
