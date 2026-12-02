import { useEffect } from 'react';
import { Text } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { Sticker } from '@/components/gallery-art';
import { spacing, themedStyles, typography } from '@/theme';

export function AllVotesSticker({ celebrate, onPulse }: { celebrate: boolean; onPulse: () => void }) {
  const styles = useStyles();
  const scale = useSharedValue(1);
  const animation = useAnimatedStyle(() => ({ transform: [{ rotate: '-6deg' }, { scale: scale.value }] }));

  useEffect(() => {
    if (!celebrate) return;
    scale.set(withSequence(ReduceMotion.System,
      withTiming(1.09, { duration: 150 }), withTiming(1, { duration: 240 })));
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
    borderRadius: 16, borderWidth: 2, borderColor: '#FFFBEF', backgroundColor: colors.goldSurface,
  },
  label: { ...typography.caption, color: colors.onGold, fontWeight: '800', flexShrink: 1 },
}));
