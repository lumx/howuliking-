import { useEffect } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { motionDuration, motionDurations, motionEasing } from '@/design-system/motion';
import { StepList } from '@/design-system/ui';
import { mediaColors, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

const sendStages = [
  { id: 'preparing', label: 'Prepare photo' },
  { id: 'sending', label: 'Upload photo' },
  { id: 'checking', label: 'Check photo and send round' },
] as const;
type SendStage = typeof sendStages[number]['id'];
export type PhotoProgress = { label: string; percent?: number; stage?: SendStage };
export type RoundPhotoProgress = PhotoProgress & { stage: SendStage; ringPercent: number };

export function PhotoProgressBar({ label, percent, stage, overlay, showPercent }: PhotoProgress & {
  overlay?: boolean; showPercent?: boolean;
}) {
  const styles = useStyles();
  const segments = stage ? sendStages.map(step => step.id) : ['local'];
  const active = stage ? segments.indexOf(stage) : 0;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={percent === undefined ? undefined : { min: 0, max: 100, now: percent }}
    pointerEvents="none" style={[styles.row, overlay && styles.overlay]}>
    <View style={styles.bar}>
      {segments.map((key, index) => <ProgressSegment key={index === active && percent === undefined ? 'sweep-' + key : key} overlay={overlay}
        percent={index === active ? percent : index < active ? 100 : 0} />)}
    </View>
    {showPercent && percent !== undefined && <Text accessible={false} style={styles.percent}>{percent}%</Text>}
  </View>;
}

export function PhotoProgressSummary({ label, percent, stage }: PhotoProgress) {
  const styles = useStyles();
  if (stage) return <StepList steps={sendStages} current={stage} currentLabel={label} percent={percent} progress />;
  return <View style={styles.summary}>
    <PhotoProgressBar label={label} percent={percent} />
    <Text accessibilityLiveRegion={percent === undefined ? 'polite' : 'none'} style={styles.percent}>
      {label}{percent !== undefined && ` ${percent}%`}
    </Text>
  </View>;
}

export function RoundProgressRing({ label, percent, ringPercent, overlay }: RoundPhotoProgress & { overlay?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const reducedMotion = useReducedMotion();
  const stroke = overlay ? mediaColors.overlayFill : colors.action;
  const track = overlay ? mediaColors.overlayTrack : colors.line;
  const circumference = 2 * Math.PI * 20;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.roundIndicator, overlay && styles.roundIndicatorOverlay]}>
    <Svg width={48} height={48} viewBox="0 0 48 48">
      <Circle cx={24} cy={24} r={20} stroke={track} strokeWidth={3} fill="none" />
      {ringPercent > 0 && <Circle cx={24} cy={24} r={20} fill="none" stroke={stroke} strokeWidth={3}
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ringPercent / 100)}
        strokeLinecap="round" rotation={-90} originX={24} originY={24} />}
    </Svg>
    {percent === undefined && !reducedMotion && <ActivityIndicator accessibilityLabel={label} color={stroke} size="small"
      style={styles.ringActivity} />}
  </View>;
}

const sweepWidth = 30;

function ProgressSegment({ percent, overlay }: { percent?: number; overlay?: boolean }) {
  const styles = useStyles();
  const reducedMotion = useReducedMotion();
  const offset = useSharedValue(percent === undefined ? 0 : -100);
  useEffect(() => {
    if (percent === undefined) {
      offset.value = 0;
      // Percentage translations are relative to the moving segment, not the track.
      const travel = (100 - sweepWidth) * 100 / sweepWidth;
      if (!reducedMotion) offset.value = withRepeat(withTiming(travel, {
        duration: motionDurations.indeterminate, easing: motionEasing.standard(),
      }), -1, true);
    } else {
      offset.value = withTiming(percent - 100, { duration: motionDuration(motionDurations.progress, reducedMotion) });
    }
    return () => cancelAnimation(offset);
  }, [offset, percent, reducedMotion]);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: `${offset.value}%` as const }],
  }));
  return <View style={[styles.track, overlay && styles.overlayTrack]}>
    <Animated.View style={[styles.fill, percent === undefined && styles.sweep, overlay && styles.overlayFill, animatedStyle]} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  summary: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  bar: { flex: 1, flexDirection: 'row', gap: spacing.xs },
  percent: { ...typography.caption, color: colors.muted },
  overlay: { width: '76%', maxWidth: 180, alignSelf: 'center', backgroundColor: mediaColors.overlay, borderRadius: 12, padding: spacing.sm },
  track: { flex: 1, height: 6, overflow: 'hidden', borderRadius: 3, backgroundColor: colors.line },
  sweep: { width: `${sweepWidth}%` },
  fill: { width: '100%', position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 3, backgroundColor: colors.action },
  overlayTrack: { backgroundColor: mediaColors.overlayTrack },
  overlayFill: { backgroundColor: mediaColors.overlayFill },
  roundIndicator: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  roundIndicatorOverlay: { backgroundColor: mediaColors.overlay },
  ringActivity: { position: 'absolute' },
}));
