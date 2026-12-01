import { GalleryIcon, type GalleryIconName } from '@/components/gallery-icon';
import type { ComponentProps, ComponentRef, PropsWithChildren, ReactNode, Ref } from 'react';
import { Children, useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import {
  AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useColorScheme, useWindowDimensions,
  type LayoutChangeEvent, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { themedStyles, useColors, radius, spacing, typography } from '@/theme';

const screenEdges = ['top', 'left', 'right', 'bottom'] as const;
const tabEdges = ['top', 'left', 'right'] as const;

type ScreenProps = PropsWithChildren<{ style?: StyleProp<ViewStyle>; tab?: boolean; bottomActions?: boolean }>;

export function Screen({ children, style, tab, bottomActions }: ScreenProps) {
  const styles = useStyles();
  return <SafeAreaView edges={tab ? tabEdges : screenEdges} style={[styles.screen, bottomActions && styles.bottomActions, style]}>{children}</SafeAreaView>;
}

export function KeyboardLayout({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return (
    <KeyboardAvoidingView style={[styles.fill, style]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      {children}
    </KeyboardAvoidingView>
  );
}

export function ScrollScreen({ children, keyboard, contentStyle, footer, scrollRef, ...props }: Omit<ScreenProps, 'bottomActions'> & {
  keyboard?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  footer?: ReactNode;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
}) {
  const styles = useStyles();
  const content = (
    <>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.scrollContent, contentStyle]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer}
    </>
  );
  return <Screen {...props} bottomActions={Boolean(footer)}>{keyboard ? <KeyboardLayout>{content}</KeyboardLayout> : content}</Screen>;
}

function useContentWidth() {
  const { width, fontScale } = useWindowDimensions();
  const [laidOutWidth, setLaidOutWidth] = useState<number>();
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => setLaidOutWidth(nativeEvent.layout.width);
  return { onLayout, textWidth: (laidOutWidth ?? width - 2 * spacing.md) / fontScale };
}

export function Header({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const stack = Boolean(right) && textWidth < 270;
  return <View onLayout={right ? onLayout : undefined} style={[styles.header, stack && styles.stackedHeader]}>
    <View style={!stack && styles.headerText}>
      <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
    {right}
  </View>;
}

export function SectionHeading({ title, action }: { title: string; action?: ReactNode }) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const stack = Boolean(action) && textWidth < 270;
  return <View onLayout={action ? onLayout : undefined} style={[styles.sectionHeading, stack && styles.sectionStack]}>
    <Text accessibilityRole="header" dynamicTypeRamp="title3" style={[styles.sectionTitle, !stack && styles.fill]}>{title}</Text>
    {action}
  </View>;
}

export function Button({ label, onPress, variant = 'primary', disabled = false, busy = false, icon, testID, accessibilityLabel = label }: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  icon?: GalleryIconName;
  testID?: string;
}) {
  const styles = useStyles();
  const variants = useVariantStyles();
  const labelStyle = variants[`${variant}Label`];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: disabled && !busy, busy }}
      disabled={disabled && !busy}
      onPress={busy ? undefined : onPress}
      style={({ pressed }) => [styles.button, variants[variant], pressed && styles.pressed, (disabled || busy) && styles.disabled]}
    >
      {busy ? <ActivityIndicator accessible={false} importantForAccessibility="no" color={labelStyle.color} size="small" />
        : icon ? <GalleryIcon name={icon} size={20} color={labelStyle.color} /> : null}
      <Text style={[styles.buttonLabel, labelStyle]}>{label}</Text>
    </Pressable>
  );
}

export function ButtonRow({ children }: PropsWithChildren) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const stacked = textWidth < 280;
  return <View onLayout={onLayout} style={[styles.buttonRow, stacked && styles.stackedButtonRow]}>
    {Children.map(children, child => child ? <View style={stacked ? undefined : styles.buttonCell}>{child}</View> : null)}
  </View>;
}

export function ActionFooter({ children, pinned }: PropsWithChildren<{ pinned?: boolean }>) {
  const styles = useStyles();
  return <View style={[styles.actionFooter, pinned && styles.pinnedFooter]}>{children}</View>;
}

type NativeInputProps = ComponentProps<typeof TextInput>;

export function Input({ style, multiline, invalid, ...props }: NativeInputProps & { invalid?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const keyboardAppearance = useColorScheme() === 'dark' ? 'dark' : 'light';
  return <TextInput keyboardAppearance={keyboardAppearance} placeholderTextColor={colors.muted} multiline={multiline}
    underlineColorAndroid="transparent"
    style={[styles.input, multiline && styles.multiline, style, invalid && styles.invalidInput]} {...props} />;
}

type FieldProps = { label: string; hint?: string; required?: boolean; error?: string };

export function FormField({ label, required, hint, error, children }: PropsWithChildren<FieldProps>) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}{required ? ' (required)' : ''}</Text>
      {children}
      {error ? <FieldError message={error} /> : hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export function TextField({ label, hint, required, error, ...props }: NativeInputProps & FieldProps) {
  return <FormField label={label} hint={hint} required={required} error={error}>
    <Input accessibilityLabel={required ? `${label} (required)` : label} accessibilityHint={error || hint}
      invalid={Boolean(error)} {...props} />
  </FormField>;
}

export function IconButton({ label, icon, onPress, disabled, accent, testID }: {
  label: string;
  icon: GalleryIconName;
  onPress: () => void;
  disabled?: boolean;
  accent?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
    disabled={disabled} testID={testID} onPress={onPress}
    style={({ pressed }) => [styles.iconButton, accent && styles.iconAccent, pressed && styles.pressed, disabled && styles.disabled]}>
    <GalleryIcon name={icon} size={22} color={accent ? colors.action : colors.ink} />
  </Pressable>;
}

export function SearchField({ label, action, outlined, ...props }: TextInputProps & { label: string; action?: ReactNode; outlined?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return <View style={styles.searchRow}>
    <View style={[styles.search, outlined && styles.outlinedSearch]}>
      {!outlined && <GalleryIcon name="search-outline" size={20} color={colors.muted} />}
      <Input accessibilityLabel={label} placeholder={label} returnKeyType="search" autoCapitalize="none"
        autoCorrect={false} maxLength={120} clearButtonMode="while-editing" style={styles.searchInput} {...props} />
    </View>
    {action}
  </View>;
}

export function Segments<K extends string>({ options, value, onChange, disabled = false, minOptionWidth = 112 }: {
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (value: K) => void;
  disabled?: boolean;
  minOptionWidth?: number;
}) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const stack = textWidth < options.length * minOptionWidth;
  return <View accessibilityRole="tablist" onLayout={onLayout} style={[styles.segments, stack && styles.verticalSegments]}>
    {options.map(option => <Pressable key={option.key} accessibilityRole="tab" disabled={disabled}
      accessibilityState={{ selected: value === option.key, disabled }} onPress={() => onChange(option.key)}
      style={({ pressed }) => [styles.segment, !stack && styles.fill, value === option.key && styles.selectedSegment, pressed && styles.pressed]}>
      <Text style={[styles.segmentLabel, value === option.key && styles.selectedLabel]}>{option.label}</Text>
    </Pressable>)}
  </View>;
}

export function Divider() {
  const styles = useStyles();
  return <View style={styles.divider} />;
}

export function VerificationCodeField({ onChangeText, label = 'Verification code', ...props }: NativeInputProps & { label?: string; error?: string }) {
  return <TextField label={label} autoComplete="one-time-code" keyboardType="number-pad"
    onChangeText={(value) => onChangeText?.(value.replace(/\D/g, '').slice(0, 6))} {...props} />;
}

export function ToggleRow({ label, detail, value, disabled, onChange, style }: {
  label: string;
  detail?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityHint={detail}
      accessibilityState={{ checked: value, disabled }} disabled={disabled} onPress={() => onChange(!value)}
      style={[styles.toggle, style]}>
      <View style={styles.fill}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {detail ? <Text style={styles.toggleDetail}>{detail}</Text> : null}
      </View>
      {/* The row owns taps, including those over the native switch on Android. */}
      <View collapsable={false} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Switch value={value} disabled={disabled} ios_backgroundColor={colors.line}
          trackColor={{ false: colors.line, true: colors.action }} />
      </View>
    </Pressable>
  );
}

type NoticeAction = { label: string; onPress: () => void; disabled?: boolean };

function useNoticeAnnouncement(message: string, urgent: boolean) {
  const focused = useIsFocused();
  useEffect(() => {
    if (Platform.OS === 'ios' && focused && message) {
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: !urgent });
    }
  }, [focused, message, urgent]);
}

export function FieldError({ message, announce = true }: { message: string; announce?: boolean }) {
  const styles = useStyles();
  useNoticeAnnouncement(announce ? message : '', false);
  return <Text accessibilityLiveRegion={announce ? 'polite' : undefined} style={styles.fieldError}>{message}</Text>;
}

export function Notice({ message, tone = 'error', action }: {
  message: string;
  tone?: 'error' | 'info' | 'success';
  action?: NoticeAction;
}) {
  const styles = useStyles();
  useNoticeAnnouncement(message, tone === 'error');
  if (!message) return null;
  return (
    <View style={[styles.notice, tone === 'error' ? styles.errorNotice : styles.infoNotice]}>
      <Text
        accessibilityRole={Platform.OS === 'ios' && tone === 'error' ? 'alert' : undefined}
        accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
        style={[styles.noticeText, tone === 'error' && styles.noticeErrorText]}
      >{message}</Text>
      {action ? <View style={styles.noticeAction}>
        <Button {...action} variant="ghost" />
      </View> : null}
    </View>
  );
}

export function ErrorState({ message, action }: { message: string; action?: NoticeAction }) {
  const styles = useStyles();
  useNoticeAnnouncement(message, true);
  return (
    <View style={styles.errorState}>
      <Text accessibilityRole={Platform.OS === 'ios' ? 'alert' : undefined} accessibilityLiveRegion="assertive"
        style={styles.noticeText}>{message}</Text>
      {action ? <Button {...action} variant="secondary" /> : null}
    </View>
  );
}

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

const useVariantStyles = themedStyles((colors) => ({
  primary: { backgroundColor: colors.action },
  secondary: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft },
  primaryLabel: { color: colors.onAction },
  secondaryLabel: { color: colors.action },
  ghostLabel: { color: colors.ink },
  dangerLabel: { color: colors.danger },
}));

const useStyles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.md },
  fill: { flex: 1 },
  bottomActions: { paddingBottom: spacing.sm },
  scrollContent: { paddingBottom: spacing.lg },
  header: { minHeight: 48, flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  stackedHeader: { flexDirection: 'column', alignItems: 'stretch' },
  headerText: { flex: 1 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.xs },
  sectionStack: { flexDirection: 'column', alignItems: 'flex-start' },
  sectionTitle: { ...typography.section, color: colors.ink },
  title: { ...typography.title, ...(Platform.OS === 'android' && { letterSpacing: 0 }), color: colors.ink },
  subtitle: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
  button: { minHeight: 48, borderRadius: radius.control, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center', marginVertical: spacing.xs },
  buttonLabel: { ...typography.button, flexShrink: 1, textAlign: 'center' },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stackedButtonRow: { flexDirection: 'column', flexWrap: 'nowrap' },
  buttonCell: { flexGrow: 1, flexBasis: 136, justifyContent: 'center' },
  actionFooter: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.md, gap: spacing.xs },
  pinnedFooter: { paddingBottom: spacing.sm },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  field: { marginBottom: spacing.md },
  invalidInput: { borderColor: colors.fieldError },
  fieldError: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.fieldError, marginTop: spacing.xs },
  fieldHint: { ...typography.caption, color: colors.muted, marginTop: spacing.xs },
  fieldLabel: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.sm },
  input: { ...typography.body, minHeight: 48, borderRadius: radius.control, borderWidth: 1, borderColor: colors.line,
    backgroundColor: colors.paper, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.ink, textAlignVertical: 'center' },
  multiline: { minHeight: 100, textAlignVertical: 'top' },
  iconButton: { width: 48, height: 48, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  iconAccent: { backgroundColor: colors.actionSoft },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md,
    borderRadius: radius.control, backgroundColor: colors.inset },
  searchInput: { flex: 1, borderWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
  outlinedSearch: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, paddingHorizontal: spacing.sm },
  segments: { flexDirection: 'row', flex: 1, backgroundColor: colors.inset, gap: 3, padding: 3, borderRadius: 11 },
  verticalSegments: { flexDirection: 'column' },
  segment: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs, paddingVertical: spacing.xs,
    borderRadius: radius.control - spacing.xs },
  selectedSegment: { backgroundColor: colors.paper, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  segmentLabel: { ...typography.button, fontSize: 13, color: colors.muted, textAlign: 'center' },
  selectedLabel: { color: colors.ink, fontWeight: '700' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggleLabel: { ...typography.body, color: colors.ink, fontWeight: '700' },
  toggleDetail: { ...typography.caption, color: colors.muted },
  notice: { borderLeftWidth: 2, marginVertical: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm },
  noticeAction: { alignSelf: 'center', maxWidth: '100%' },
  errorNotice: { borderLeftColor: colors.danger, backgroundColor: colors.dangerSoft },
  infoNotice: { borderLeftColor: colors.action, backgroundColor: colors.actionSoft },
  noticeText: { ...typography.body, color: colors.ink },
  noticeErrorText: { color: colors.danger },
  errorState: { gap: spacing.sm, paddingVertical: spacing.md },
  card: { paddingVertical: spacing.sm, marginBottom: spacing.sm },
}));
