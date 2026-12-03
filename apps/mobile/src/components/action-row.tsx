import { GalleryIcon, type GalleryIconName } from '@/components/gallery-icon';
import { IconLabel } from '@/components/icon-label';
import { useSelectionColors } from '@/components/ui';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '@/theme';

type RowProps = { label: string; detail?: string; onPress: () => void; disabled?: boolean };

export function ActionRow({ label, detail, icon, onPress, disabled }: RowProps & { icon?: GalleryIconName }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress} disabled={disabled} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.action, pressed && styles.selected, disabled && styles.disabled]}>
      <RowLabel label={label} detail={detail} icon={icon} />
      <GalleryIcon name="chevron-forward" size={15} color={colors.muted} />
    </Pressable>
  );
}

export function ChoiceRow({ label, detail, onPress, checked, disabled, leading, role = 'checkbox', showDivider = true }: RowProps & {
  checked: boolean;
  leading?: ReactNode;
  role?: 'checkbox' | 'radio';
  showDivider?: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const selection = useSelectionColors();
  const active = checked && !disabled;
  return (
    <View style={showDivider ? styles.choiceDivider : undefined}>
      <Pressable accessibilityRole={role} accessibilityLabel={detail ? `${label}, ${detail}` : label}
        accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
        style={({ pressed }) => [styles.choice, role === 'radio' && styles.radio,
          checked && role === 'checkbox' && styles.checkedRow, pressed && styles.choicePressed, disabled && styles.disabled]}>
        {leading}
        <RowLabel label={label} detail={detail} />
        <View style={[styles.indicator, role === 'radio' && styles.radioIndicator, active && { backgroundColor: selection.fill }]}>
          <GalleryIcon name={role === 'radio' ? (checked ? 'radio-button-on' : 'radio-button-off') : (checked ? 'checkbox' : 'square-outline')}
            size={24} color={active ? selection.ink : colors.muted} />
        </View>
      </Pressable>
    </View>
  );
}

function RowLabel({ label, detail, icon }: Pick<RowProps, 'label' | 'detail'> & { icon?: GalleryIconName }) {
  const styles = useStyles();
  const colors = useColors();
  return <IconLabel fillCopy label={label} detail={detail} labelStyle={styles.label} detailStyle={styles.detail}
    style={styles.copy} lineHeight={typography.item.lineHeight} iconSize={icon ? 22 : undefined}
    icon={icon ? <GalleryIcon name={icon} size={22} color={colors.ink} /> : undefined} />;
}

const useStyles = themedStyles((colors) => ({
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 48, ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  choiceDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.sm },
  selected: { backgroundColor: colors.actionSoft },
  checkedRow: { backgroundColor: colors.inset },
  choicePressed: { opacity: 0.72 },
  indicator: { width: 24, height: 24, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  radioIndicator: { borderRadius: 12 },
  radio: { minHeight: 54 },
  disabled: { opacity: 0.5 },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.item, fontSize: 15, letterSpacing: -0.45, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
