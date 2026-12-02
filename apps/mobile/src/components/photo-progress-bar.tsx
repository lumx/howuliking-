import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { spacing, themedStyles } from '@/theme';

const sendStages = ['preparing', 'uploading', 'checking'] as const;
export type PhotoProgress = { label: string; percent?: number; stage?: typeof sendStages[number] };

export function PhotoProgressBar({ label, percent, stage, overlay }: PhotoProgress & { overlay?: boolean }) {
  const styles = useStyles();
  const segments = stage ? sendStages : ['local'];
  const active = stage ? sendStages.indexOf(stage) : 0;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={percent === undefined ? undefined : { min: 0, max: 100, now: percent }}
    pointerEvents="none" style={[styles.bar, overlay && styles.overlay]}>
    {segments.map((key, index) => <ProgressSegment key={key} overlay={overlay}
      percent={index === active ? percent : index < active ? 100 : 0} />)}
  </View>;
}

function ProgressSegment({ percent, overlay }: { percent?: number; overlay?: boolean }) {
  const styles = useStyles();
  const reducedMotion = useReducedMotion();
  const fill = useSharedValue(0);
  const position = useSharedValue(0);
  useEffect(() => {
    if (percent === undefined) {
      position.value = 0;
      if (!reducedMotion) position.value = withRepeat(withTiming(70, { duration: 850, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else {
      fill.value = withTiming(percent, { duration: reducedMotion ? 0 : 220 });
    }
    return () => { cancelAnimation(position); cancelAnimation(fill); };
  }, [fill, percent, position, reducedMotion]);
  const animatedStyle = useAnimatedStyle(() => ({
    left: percent === undefined ? `${position.value}%` : '0%',
    width: percent === undefined ? '30%' : `${fill.value}%`,
  }));
  return <View style={[styles.track, overlay && styles.overlayTrack]}>
    <Animated.View style={[styles.fill, overlay && styles.overlayFill, animatedStyle]} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  bar: { flexDirection: 'row', gap: spacing.xs, alignSelf: 'stretch' },
  overlay: { width: '76%', maxWidth: 180, alignSelf: 'center', backgroundColor: '#17171CE0', borderRadius: 12, padding: spacing.sm },
  track: { flex: 1, height: 6, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.line },
  fill: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3, backgroundColor: colors.action },
  overlayTrack: { backgroundColor: '#FFFFFF59' },
  overlayFill: { backgroundColor: '#FFF' },
}));
