import { Easing } from 'react-native-reanimated';

/** Build easing curves only when an animation uses them. */
export const motionEasing = {
  standard: () => Easing.inOut(Easing.ease),
  out: () => Easing.out(Easing.ease),
} as const;
