import { GalleryIcon } from '@/components/gallery-icon';
import type { ComponentProps, ReactNode } from 'react';
import type { Ionicons } from '@expo/vector-icons';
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
      {icon ? <GalleryIcon name={icon} size={22} color={colors.ink} /> : null}
      <RowLabel label={label} detail={detail} />
      <GalleryIcon name="chevron-forward" size={15} color={colors.muted} />
    </Pressable>
  );
}

export function ChoiceRow({ label, detail, onPress, checked, disabled, leading, role = 'checkbox' }: RowProps & {
  checked: boolean;
  leading?: ReactNode;
  role?: 'checkbox' | 'radio';
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
      style={[styles.choice, role === 'radio' && styles.radio, checked && role === 'checkbox' && styles.selected, disabled && styles.disabled]}>
      {leading}
      <RowLabel label={label} detail={detail} />
      <GalleryIcon name={role === 'radio' ? (checked ? 'radio-button-on' : 'radio-button-off') : (checked ? 'checkbox' : 'square-outline')}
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
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 7, gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  selected: { backgroundColor: colors.actionSoft },
  radio: { minHeight: 54 },
  disabled: { opacity: 0.5 },
  copy: { flex: 1 },
  label: { ...typography.item, fontSize: 15, letterSpacing: -0.45, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
