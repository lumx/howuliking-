import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '@/theme';

type Icon = ComponentProps<typeof Ionicons>['name'];
type RowProps = { label: string; detail?: string; onPress: () => void; disabled?: boolean };

export function ActionRow({ label, detail, icon, onPress }: RowProps & { icon?: Icon }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress} style={({ pressed }) => [styles.action, pressed && styles.selected]}>
      {icon ? <Ionicons accessible={false} name={icon} size={21} color={colors.ink} /> : null}
      <RowLabel label={label} detail={detail} />
      <Ionicons accessible={false} name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

export function ChoiceRow({ label, detail, onPress, checked, disabled }: RowProps & { checked: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
      style={[styles.choice, checked && styles.selected]}>
      <RowLabel label={label} detail={detail} />
      {checked ? <Ionicons accessible={false} name="checkmark" size={20} color={colors.coral} /> : null}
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
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 56, padding: spacing.md, gap: spacing.sm },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, padding: spacing.sm, gap: spacing.sm, marginVertical: 3,
    borderWidth: 1, borderRadius: 12, borderColor: colors.line, backgroundColor: colors.paper },
  selected: { backgroundColor: colors.coralSoft, borderColor: colors.coral },
  copy: { flex: 1 },
  label: { ...typography.body, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
