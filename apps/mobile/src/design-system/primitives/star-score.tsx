import { Pressable, Text, View } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { GalleryIcon } from '../icons/gallery-icon';
import { themedStyles, typography, useColors } from '../tokens';

export const maxScore = 5;
const stars = [1, 2, 3, 4, 5] as const;

export function StarPicker({ label, value, disabled, allowZero = false, onChange, testID }: {
  label: string; value?: number | null; disabled: boolean; allowZero?: boolean;
  onChange: (score: number) => void; testID?: (score: number) => string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { onLayout, availableWidth, fontScale } = useContentWidth();
  const minTargetWidth = 48;
  const stack = allowZero && availableWidth < stars.length * minTargetWidth + minTargetWidth * Math.max(1, fontScale / 2);
  const wrapStars = availableWidth < stars.length * minTargetWidth;
  return <View onLayout={onLayout} accessible={false} accessibilityRole="radiogroup" accessibilityLabel={label}
    style={[styles.control, allowZero && styles.scale, stack && styles.stacked]}>
    {allowZero && <Pressable accessibilityRole="radio" accessibilityLabel={`0 out of 5 for ${label}`}
      accessibilityState={{ checked: value === 0, disabled }} disabled={disabled} onPress={() => onChange(0)} testID={testID?.(0)}
      style={({ pressed }) => [styles.zero, value === 0 && styles.selectedZero, pressed && styles.pressed]}>
      <Text style={[styles.zeroText, value === 0 && styles.selectedText]}>0</Text>
    </Pressable>}
    <View style={[styles.stars, wrapStars && styles.wrappedStars]}>
      {stars.map(star => {
        const filled = value != null && star <= value;
        return <Pressable key={star} accessibilityRole="radio" accessibilityLabel={`${star} out of 5 for ${label}`}
          accessibilityState={{ checked: value === star, disabled }} disabled={disabled} testID={testID?.(star)}
          onPress={() => onChange(star)} style={({ pressed }) => [styles.star, wrapStars && styles.wrappedStar, pressed && styles.pressed]}>
          <GalleryIcon name="star-outline" size={29} color={filled ? colors.ink : colors.starEmpty}
            fill={filled ? colors.goldSurface : 'none'} />
        </Pressable>;
      })}
    </View>
  </View>;
}

const useStyles = themedStyles(colors => ({
  control: { flexDirection: 'row', alignItems: 'stretch' },
  scale: { backgroundColor: colors.inset, borderRadius: 9 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  stars: { flexDirection: 'row', flexGrow: 1, backgroundColor: colors.inset, borderRadius: 9 },
  wrappedStars: { flexWrap: 'wrap' },
  wrappedStar: { flexGrow: 0, flexBasis: '33.333%' },
  star: { flex: 1, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  zero: { minHeight: 48, minWidth: 48, paddingHorizontal: 8, borderRadius: 9,
    alignItems: 'center', justifyContent: 'center' },
  selectedZero: { backgroundColor: colors.goldSurface, borderColor: colors.onGold, borderWidth: 1 },
  zeroText: { ...typography.item, color: colors.ink }, selectedText: { color: colors.onGold },
  pressed: { opacity: 0.68 },
}));
