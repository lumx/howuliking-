import { GalleryIcon, type GalleryIconName } from '../icons/gallery-icon';
import { IconLabel } from '../icons/icon-label';
import { useSelectionColors } from '../layout/screen-context';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '../tokens';

type RowProps = { label: string; detail?: string; onPress: () => void; disabled?: boolean };

export function ActionRow({ label, detail, icon, onPress, disabled, external, expanded }: RowProps & { expanded?: boolean; icon?: GalleryIconName; external?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress} disabled={disabled} accessibilityState={{ disabled, expanded }}
      style={({ pressed }) => [styles.action, pressed && styles.selected, disabled && styles.disabled]}>
      <RowLabel label={label} detail={detail} icon={icon} />
      {external ? <View style={styles.external}><GalleryIcon name="arrow-up-outline" size={17} color={colors.muted} /></View>
        : <GalleryIcon name={expanded === undefined ? 'chevron-forward' : expanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.muted} />}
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
  const selection = useSelectionColors();
  const active = checked && !disabled;
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityState={{ checked, disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.choice, role === 'radio' && styles.radio,
        checked && role === 'checkbox' && styles.checkedRow, pressed && styles.choicePressed, disabled && !checked && styles.disabled]}>
      {leading}
      <RowLabel label={label} detail={detail} />
      <View style={[styles.indicator, active && role === 'checkbox' && { backgroundColor: selection.fill }]}>
        <GalleryIcon name={role === 'radio' ? (checked ? 'radio-button-on' : 'radio-button-off') : (checked ? 'checkbox' : 'square-outline')}
          size={24} fill={active && role === 'radio' ? selection.fill : undefined} color={active ? selection.ink : colors.muted} />
      </View>
    </Pressable>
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
  external: { transform: [{ rotate: '45deg' }] },
  action: { flexDirection: 'row', alignItems: 'center', minHeight: 48, ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.sm },
  choice: { flexDirection: 'row', alignItems: 'center', minHeight: 48, ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.sm },
  selected: { backgroundColor: colors.actionSoft },
  checkedRow: { backgroundColor: colors.inset },
  choicePressed: { opacity: 0.72 },
  indicator: { width: 24, height: 24, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  radio: { minHeight: 54 },
  disabled: { opacity: 0.5 },
  copy: { flex: 1, minWidth: 0 },
  label: { ...typography.item, fontSize: 15, letterSpacing: -0.45, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
