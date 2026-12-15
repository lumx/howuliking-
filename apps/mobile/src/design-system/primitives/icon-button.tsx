import { type ComponentRef, type Ref } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { GalleryIcon, type GalleryIconName } from '../icons/gallery-icon';
import { useSelectionColors } from '../layout/screen-context';
import { themedStyles, useColors, radius } from '../tokens';

export const iconButtonSize = 48;

export const controlIconSize = 22;

export function IconButton({ label, icon, iconSize = controlIconSize, onPress, onLongPress, accessibilityHint, disabled, expanded, selected, accent, color, testID, ref }: {
  label: string;
  icon: GalleryIconName;
  iconSize?: number;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityHint?: string;
  disabled?: boolean;
  expanded?: boolean;
  selected?: boolean;
  accent?: boolean;
  color?: string;
  testID?: string;
  ref?: Ref<ComponentRef<typeof Pressable>>;
}) {
  const styles = useStyles();
  const colors = useColors();
  const selection = useSelectionColors();
  return <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled, expanded, selected }} disabled={disabled} testID={testID} onPress={onPress} onLongPress={onLongPress}
    style={({ pressed }) => [styles.iconButton, accent && { backgroundColor: selection.fill, borderColor: selection.ink, borderWidth: StyleSheet.hairlineWidth },
      pressed && styles.pressed, disabled && styles.disabled]}>
    <GalleryIcon name={icon} size={iconSize} color={accent ? selection.ink : color ?? colors.ink} />
  </Pressable>;
}

const useStyles = themedStyles(() => ({
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  iconButton: { width: iconButtonSize, height: iconButtonSize, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
}));
