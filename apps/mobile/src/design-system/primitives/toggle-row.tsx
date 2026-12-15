import { type ReactNode, useContext } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ScreenAccent } from '../layout/screen-context';
import { bannerInk, themedStyles, useColors, spacing, typography } from '../tokens';

export function ToggleRow({ label, detail, value, disabled, busy, onChange, style, action }: {
  action?: ReactNode;
  label: string;
  detail?: string;
  value: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (value: boolean) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const colors = useColors();
  const accent = useContext(ScreenAccent);
  const checked = value && !disabled;
  const track = checked ? accent ?? colors.action : disabled ? colors.inset : colors.paper;
  const thumb = checked ? (accent ? bannerInk : colors.onAction) : colors.muted;
  const copy = <View style={styles.fill}>
    <Text style={styles.toggleLabel}>{label}</Text>
    {detail ? <Text style={styles.toggleDetail}>{detail}</Text> : null}
  </View>;
  const indicator = <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.toggleTrack, value && styles.toggleTrackOn,
      { backgroundColor: track, borderColor: checked ? thumb : colors.muted }]}>
    <View style={[styles.toggleThumb, { backgroundColor: thumb }]} />
  </View>;
  const toggle = () => onChange(!value);
  const control = <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityHint={detail}
    accessibilityState={{ checked: value, disabled: disabled || busy, busy }} disabled={disabled || busy} onPress={toggle}
    style={[styles.toggle, !action && style]}>
    {!action && copy}
    {indicator}
  </Pressable>;
  if (!action) return control;
  return <View style={[styles.toggle, style]}>
    <Pressable accessible={false} style={[styles.fill, styles.toggle]} disabled={disabled || busy} onPress={toggle}>{copy}</Pressable>
    {action}
    {control}
  </View>;
}

const useStyles = themedStyles(colors => ({
  fill: { flex: 1, minWidth: 0 },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggleTrack: { width: 48, height: 28, borderRadius: 14, borderWidth: 1, paddingHorizontal: 3,
    justifyContent: 'center', alignItems: 'flex-start' },
  toggleTrackOn: { alignItems: 'flex-end' },
  toggleThumb: { width: 20, height: 20, borderRadius: 10 },
  toggleLabel: { ...typography.body, color: colors.ink, fontWeight: '700' },
  toggleDetail: { ...typography.caption, color: colors.muted },
}));
