import { FadeInDown, FadeOutUp, ReduceMotion } from 'react-native-reanimated';
import { motionDurations } from './tokens';

export function createFeedbackEnter() {
  return FadeInDown.duration(motionDurations.feedbackEnter).reduceMotion(ReduceMotion.System);
}

export function createFeedbackExit() {
  return FadeOutUp.duration(motionDurations.feedbackExit).reduceMotion(ReduceMotion.System);
}
