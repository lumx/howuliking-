import type { ComponentProps, ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '@/theme';

type Icon = ComponentProps<typeof Ionicons>['name'];
type RowProps = { label: string; detail?: string; onPress: () => void; disabled?: boolean };

export function ActionRow({ label, detail, icon, onPress, disabled }: RowProps & { icon?: Icon }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress} disabled={disabled} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.action, pressed && styles.selected, disabled && styles.disabled]}>
      {icon ? <Ionicons accessible={false} name={icon} size={21} color={colors.ink} /> : null}
      <RowLabel label={label} detail={detail} />
      <Ionicons accessible={false} name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

export function ChoiceRow({ label, detail, onPress, checked, disabled, leading }: RowProps & {
  checked: boolean;
  leading?: ReactNode;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
      style={[styles.choice, checked && styles.selected, disabled && styles.disabled]}>
      {leading}
      <RowLabel label={label} detail={detail} />
      <Ionicons accessible={false} name={checked ? 'checkbox' : 'square-outline'}
        size={20} color={checked ? colors.action : colors.muted} />
    </Pressable>
  );
}

function RowLabel({ label, detail }: Pick<RowProps, 'label' | 'detail'>) {
  const styles = useStyles();
  return (
    <View style={styles.copy}>
      <Text style={styles.label}>{label}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: spacing.sm, gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  selected: { backgroundColor: colors.actionSoft },
  disabled: { opacity: 0.5 },
  copy: { flex: 1 },
  label: { ...typography.item, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
