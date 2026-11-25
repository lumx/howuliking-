import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { GalleryIcon } from './gallery-icon';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export const maxScore = 5;
const stars = [1, 2, 3, 4, 5] as const;

export function StarPicker({ label, value, disabled, allowZero = false, onChange, testID }: {
  label: string; value?: number | null; disabled: boolean; allowZero?: boolean;
  onChange: (score: number) => void; testID?: (score: number) => string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stack = allowZero && (width - 2 * spacing.md < 300 || fontScale > 1.6);
  return <View accessible={false} accessibilityRole="radiogroup" accessibilityLabel={label}
    style={[styles.control, stack && styles.stacked]}>
    {allowZero && <Pressable accessibilityRole="radio" accessibilityLabel={`0 out of 5 for ${label}`}
      accessibilityState={{ checked: value === 0, disabled }} disabled={disabled} onPress={() => onChange(0)} testID={testID?.(0)}
      style={({ pressed }) => [styles.zero, value === 0 && styles.selectedZero, pressed && styles.pressed]}>
      <Text style={[styles.zeroText, value === 0 && styles.selectedText]}>0</Text>
    </Pressable>}
    <View style={styles.stars}>
      {stars.map(star => {
        const filled = value != null && star <= value;
        return <Pressable key={star} accessibilityRole="radio" accessibilityLabel={`${star} out of 5 for ${label}`}
          accessibilityState={{ checked: value === star, disabled }} disabled={disabled} testID={testID?.(star)}
          onPress={() => onChange(star)} style={({ pressed }) => [styles.star, pressed && styles.pressed]}>
          <GalleryIcon name="star-outline" size={29} color={filled ? colors.ink : colors.starEmpty}
            fill={filled ? colors.goldSurface : 'none'} />
        </Pressable>;
      })}
    </View>
  </View>;
}

const useStyles = themedStyles(colors => ({
  control: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.xs },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  stars: { flexDirection: 'row', flexGrow: 1, backgroundColor: colors.inset, borderRadius: 9 },
  star: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  zero: { alignSelf: 'flex-start', minHeight: 48, minWidth: 48, paddingHorizontal: 8, borderRadius: 9,
    borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  selectedZero: { backgroundColor: colors.goldSurface, borderColor: colors.onGold },
  zeroText: { ...typography.item, color: colors.ink }, selectedText: { color: colors.onGold },
  pressed: { opacity: 0.68 },
}));
