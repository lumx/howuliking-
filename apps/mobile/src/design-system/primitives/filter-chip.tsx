import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { radius, spacing, themedStyles, typography, useColors } from '../tokens';
import { IconLabel } from '../icons/icon-label';
import { useSelectionColors } from '../layout/screen-context';

const iconSize = 18;

export const filterChipRow = { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm } as const;

export function FilterChipGroup({ label, inline, children }: { label: string; inline: ReactNode; children?: ReactNode }) {
  const styles = useStyles();
  return <View accessibilityRole="radiogroup" accessibilityLabel={label}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.heading}>{label}</Text>
      <View style={filterChipRow}>{inline}</View>
    </View>
    {children && <View style={filterChipRow}>{children}</View>}
  </View>;
}

export function FilterChip({ label, checked, onPress, disabled, role = 'radio', icon, iconOnly, equalWidth }: {
  label: string;
  checked: boolean;
  equalWidth?: boolean;
  onPress: () => void;
  disabled?: boolean;
  role?: 'checkbox' | 'radio';
  icon?: (size: number, color: string) => ReactNode;
  iconOnly?: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const selection = useSelectionColors();
  const active = checked && !disabled;
  const ink = active ? selection.ink : disabled ? colors.muted : colors.ink;
  const graphic = icon?.(iconSize, ink);
  return <Pressable accessibilityRole={role} accessibilityLabel={label} accessibilityState={{ checked, disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.target, equalWidth && styles.column, pressed && styles.pressed]}>
    <View style={[styles.chip, active && { backgroundColor: selection.fill, borderColor: selection.ink }, disabled && styles.disabled]}>
      {iconOnly ? graphic : <IconLabel compact label={label} icon={graphic} iconSize={iconSize} lineHeight={typography.caption.lineHeight}
        labelStyle={[styles.label, { color: ink }]} />}
    </View>
  </Pressable>;
}

const useStyles = themedStyles(colors => ({
  header: { ...filterChipRow, alignItems: 'center', justifyContent: 'space-between' },
  heading: { ...typography.body, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  target: { minWidth: 48, minHeight: 48, maxWidth: '100%', justifyContent: 'center' },
  column: { flexBasis: '30%', minWidth: 90, flexGrow: 1 },
  chip: { minHeight: 38, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10,
    paddingVertical: spacing.xs, borderWidth: 1, borderColor: colors.line,
    borderRadius: radius.control, backgroundColor: colors.paper },
  label: { ...typography.caption, fontWeight: '600', textAlign: 'center' },
  disabled: { backgroundColor: colors.canvas },
  pressed: { opacity: 0.72 },
}));
