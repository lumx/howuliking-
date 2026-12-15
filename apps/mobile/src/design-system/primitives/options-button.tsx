import { type ComponentRef, type PropsWithChildren, type Ref } from 'react';
import { Pressable, View } from 'react-native';
import { GalleryIcon } from '../icons/gallery-icon';
import { themedStyles, useColors, radius, spacing } from '../tokens';
import { iconButtonSize } from './icon-button';

export function OptionsButton({ label, accessibilityHint, onPress, onLongPress, disabled, color, ref, children }: PropsWithChildren<{
  label: string;
  accessibilityHint?: string;
  onPress: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  color?: string;
  ref?: Ref<ComponentRef<typeof Pressable>>;
}>) {
  const styles = useStyles();
  const colors = useColors();
  return <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} onLongPress={onLongPress}
    style={({ pressed }) => [children ? styles.optionsRow : styles.iconButton, pressed && styles.pressed, disabled && styles.disabled]}>
    {children && <View style={styles.fill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {children}
    </View>}
    <View pointerEvents="none" style={styles.iconButton}>
      <GalleryIcon name="ellipsis-horizontal" size={22} color={color ?? colors.muted} />
    </View>
  </Pressable>;
}

const useStyles = themedStyles(() => ({
  fill: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  iconButton: { width: iconButtonSize, height: iconButtonSize, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  optionsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));
