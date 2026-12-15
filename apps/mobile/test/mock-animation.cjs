const { View } = require('react-native');

const transition = { duration: () => transition, reduceMotion: () => transition };
const createAnimatedComponent = Component => Component;

module.exports = {
  __esModule: true,
  default: { View, createAnimatedComponent },
  createAnimatedComponent,
  Easing: { ease: t => t, inOut: fn => fn, out: fn => fn },
  FadeInDown: transition,
  FadeOutUp: transition,
  ReduceMotion: { System: 'system' },
};
