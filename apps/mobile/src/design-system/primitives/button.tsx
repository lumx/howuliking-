import { createContext, useContext } from 'react';
import { ScreenAccent } from '../layout/screen-context';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { GalleryIcon, type GalleryIconName } from '../icons/gallery-icon';
import { bannerInk, radius, spacing, themedStyles, typography } from '../tokens';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export type ButtonProps = {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  busy?: boolean;
  compact?: boolean;
  icon?: GalleryIconName;
  testID?: string;
};

export const InButtonRow = createContext(false);

export function Button(props: ButtonProps) {
  const accent = useContext(ScreenAccent);
  const stretch = useContext(InButtonRow);
  return <ButtonControl {...props} accent={accent} stretch={stretch} />;
}

export function ButtonControl({ label, onPress, variant = 'primary', disabled = false, busy = false, icon, testID,
  compact, accessibilityLabel = label, accent, stretch, inNotice }: ButtonProps & {
  accent?: string;
  stretch?: boolean;
  inNotice?: boolean;
}) {
  const styles = useStyles();
  const fill = variant === 'primary' ? accent : undefined;
  const labelVariant = accent && variant === 'secondary' ? 'ghost' : variant;
  const labelColor = inNotice || fill ? bannerInk : styles[`${labelVariant}Label`].color;
  const { fontScale } = useWindowDimensions();
  const paddingVertical = Math.max(spacing.sm, Math.round(typography.button.fontSize * fontScale / 2));
  const paddingHorizontal = compact ? spacing.xs : paddingVertical + spacing.xs;
  const labelInsets = { paddingVertical, paddingHorizontal };
  const accentFill = fill ? { backgroundColor: fill } : undefined;
  const labelInk = { color: labelColor };

  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled: disabled && !busy, busy }} disabled={disabled && !busy} onPress={busy ? undefined : onPress}
    style={({ pressed }) => [styles.button, labelInsets, styles[variant], fill && styles.accentOutline, accentFill,
      inNotice && styles.noticeAction, stretch && styles.stretch, pressed && styles.pressed, (disabled || busy) && styles.disabled]}>
    {busy ? <ActivityIndicator accessible={false} importantForAccessibility="no" color={labelColor} size="small" />
      : icon ? <GalleryIcon name={icon} size={Math.round(typography.button.lineHeight * fontScale)} color={labelColor} /> : null}
    <Text style={[styles.label, compact && styles.compactLabel, labelInk]}>{label}</Text>
  </Pressable>;
}

const useStyles = themedStyles(colors => ({
  button: { minHeight: 48, borderRadius: radius.surface, flexDirection: 'row', gap: spacing.sm,
    alignItems: 'center', justifyContent: 'center', marginVertical: spacing.xs },
  label: { ...typography.button, flexShrink: 1, textAlign: 'center' },
  compactLabel: { ...typography.caption, fontWeight: '600' },
  stretch: { flexGrow: 1 },
  noticeAction: { alignSelf: 'center', maxWidth: '100%', marginVertical: 0 },
  accentOutline: { borderWidth: StyleSheet.hairlineWidth, borderColor: bannerInk },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  primary: { backgroundColor: colors.action },
  secondary: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft },
  primaryLabel: { color: colors.onAction },
  secondaryLabel: { color: colors.action },
  ghostLabel: { color: colors.ink },
  dangerLabel: { color: colors.danger },
}));
