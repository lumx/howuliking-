import { useContext } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { ScreenAccent } from '../layout/screen-context';
import { bannerInk, themedStyles, radius, spacing, typography } from '../tokens';

const segmentGap = 3;

export function Segments<K extends string>({ options, value, onChange, disabled = false, minOptionWidth = 112, useAccent = true }: {
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (value: K) => void;
  disabled?: boolean;
  minOptionWidth?: number;
  useAccent?: boolean;
}) {
  const styles = useStyles();
  const { onLayout, availableWidth, fontScale } = useContentWidth();
  const accent = useContext(ScreenAccent);
  const stack = availableWidth - (options.length + 1) * segmentGap < options.length * minOptionWidth * fontScale;
  return <View accessibilityRole="tablist" onLayout={onLayout} style={[styles.segments, stack && styles.verticalSegments]}>
    {options.map(option => {
      const selected = value === option.key;
      const fill = selected && !disabled && useAccent ? accent : undefined;
      return <Pressable key={option.key} accessibilityRole="tab" disabled={disabled}
        accessibilityState={{ selected, disabled }} onPress={() => onChange(option.key)}
        style={({ pressed }) => [styles.segment, !stack && styles.fill, selected && styles.selectedSegment,
          fill && styles.accentOutline, fill && { backgroundColor: fill }, pressed && styles.pressed]}>
        <Text style={[styles.segmentLabel, selected && styles.selectedLabel, fill && styles.filledSegmentLabel]}>{option.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const useStyles = themedStyles(colors => ({
  fill: { flex: 1, minWidth: 0 },
  accentOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: bannerInk },
  pressed: { opacity: 0.72 },
  segments: { flexDirection: 'row', flex: 1, minWidth: 0, backgroundColor: colors.inset, gap: segmentGap, padding: segmentGap, borderRadius: radius.surface },
  verticalSegments: { flexDirection: 'column' },
  segment: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs, paddingVertical: spacing.xs,
    borderRadius: radius.surface - segmentGap, borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
  selectedSegment: { backgroundColor: colors.paper, borderColor: colors.line },
  segmentLabel: { ...typography.button, fontSize: 13, color: colors.muted, textAlign: 'center' },
  filledSegmentLabel: { color: bannerInk },
  selectedLabel: { color: colors.ink, fontWeight: '700' },
}));
