import type { ReactNode } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { spacing } from '../tokens';

type IconLabelProps = Pick<TextProps, 'accessibilityLiveRegion' | 'accessibilityRole'> & {
  icon?: ReactNode;
  iconSize?: number;
  label: string;
  lineHeight: number;
  detail?: string;
  compact?: boolean;
  fillCopy?: boolean;
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  detailStyle?: StyleProp<TextStyle>;
};

export function IconLabel({ icon, iconSize = 0, label, lineHeight, detail, compact, fillCopy, style, labelStyle, detailStyle,
  accessibilityLiveRegion, accessibilityRole }: IconLabelProps) {
  const { fontScale } = useWindowDimensions();
  const firstLineHeight = lineHeight * fontScale;
  const iconFrame = { minHeight: Math.max(iconSize, firstLineHeight) };
  const copyInset = icon ? { paddingTop: Math.max(0, (iconSize - firstLineHeight) / 2) } : undefined;

  return <View style={[styles.row, compact && styles.compact, style]}>
    {icon && <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.icon, iconFrame]}>{icon}</View>}
    <View style={[styles.copy, fillCopy && styles.fillCopy, copyInset]}>
      <Text accessibilityLiveRegion={accessibilityLiveRegion} accessibilityRole={accessibilityRole}
        style={[labelStyle, styles.label]}>{label}</Text>
      {detail ? <Text style={detailStyle}>{detail}</Text> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  compact: { gap: spacing.xs },
  icon: { justifyContent: 'center' },
  copy: { minWidth: 0, flexShrink: 1 },
  fillCopy: { flex: 1 },
  label: { includeFontPadding: false },
});
