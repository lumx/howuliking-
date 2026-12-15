import { useEffect } from 'react';
import { Text } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { Sticker } from '@/design-system/art';
import { motionDurations, motionScales, systemReduceMotion } from '@/design-system/motion';
import { spacing, stickerColors, themedStyles, typography } from '@/design-system/tokens';

export function AllVotesSticker({ celebrate, onPulse }: { celebrate: boolean; onPulse: () => void }) {
  const styles = useStyles();
  const scale = useSharedValue(1);
  const animation = useAnimatedStyle(() => ({ transform: [{ rotate: '-6deg' }, { scale: scale.value }] }));

  useEffect(() => {
    if (!celebrate) return;
    scale.set(withSequence(systemReduceMotion(),
      withTiming(motionScales.celebration, { duration: motionDurations.pulseIn }),
      withTiming(1, { duration: motionDurations.pulseOut })));
    onPulse();
  }, [celebrate, onPulse, scale]);

  return <Animated.View pointerEvents="none" style={[styles.sticker, animation]}>
    <Sticker kind="star" size={27} />
    <Text style={styles.label}>All votes in</Text>
  </Animated.View>;
}

const useStyles = themedStyles(colors => ({
  sticker: {
    position: 'absolute', end: spacing.sm, bottom: spacing.md, maxWidth: '80%',
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm,
    borderRadius: 16, borderWidth: 2, borderColor: stickerColors.line, backgroundColor: colors.goldSurface,
  },
  label: { ...typography.caption, color: colors.onGold, fontWeight: '800', flexShrink: 1 },
}));
