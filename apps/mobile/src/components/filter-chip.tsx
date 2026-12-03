import type { ReactNode } from 'react';
import { Pressable } from 'react-native';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { IconLabel } from '@/components/icon-label';
import { useSelectionColors } from '@/components/ui';

const iconSize = 18;

export function FilterChip({ label, checked, onPress, disabled, role = 'radio', icon }: {
  label: string;
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  role?: 'checkbox' | 'radio';
  icon?: (size: number, color: string) => ReactNode;
}) {
  const styles = useStyles();
  const colors = useColors();
  const selection = useSelectionColors();
  const active = checked && !disabled;
  const ink = active ? selection.ink : disabled ? colors.muted : colors.ink;
  return <Pressable accessibilityRole={role} accessibilityLabel={label} accessibilityState={{ checked, disabled }}
    disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.chip, active && { backgroundColor: selection.fill, borderColor: selection.ink },
      disabled && styles.disabled, pressed && styles.pressed]}>
    <IconLabel label={label} icon={icon?.(iconSize, ink)} iconSize={iconSize} lineHeight={typography.caption.lineHeight}
      labelStyle={[styles.label, { color: ink }]} />
  </Pressable>;
}

const useStyles = themedStyles(colors => ({
  chip: { minHeight: 48, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs, borderWidth: 1, borderColor: colors.line,
    borderRadius: radius.control, backgroundColor: colors.paper },
  label: { ...typography.caption, fontWeight: '600', textAlign: 'center' },
  disabled: { backgroundColor: colors.canvas },
  pressed: { opacity: 0.72 },
}));
