import type { ComponentProps, ComponentRef, PropsWithChildren, ReactNode, Ref } from 'react';
import { useEffect } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import {
  AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, TextInput, View, useColorScheme, useWindowDimensions,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { themedStyles, useColors, spacing, typography } from '@/theme';

const screenEdges = ['top', 'left', 'right', 'bottom'] as const;
const tabEdges = ['top', 'left', 'right'] as const;

type ScreenProps = PropsWithChildren<{ style?: StyleProp<ViewStyle>; tab?: boolean }>;

export function Screen({ children, style, tab }: ScreenProps) {
  const styles = useStyles();
  return <SafeAreaView edges={tab ? tabEdges : screenEdges} style={[styles.screen, style]}>{children}</SafeAreaView>;
}

export function KeyboardLayout({ children }: PropsWithChildren) {
  const styles = useStyles();
  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {children}
    </KeyboardAvoidingView>
  );
}

export function ScrollScreen({ children, keyboard, contentStyle, footer, scrollRef, ...props }: ScreenProps & {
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
  return <Screen {...props}>{keyboard ? <KeyboardLayout>{content}</KeyboardLayout> : content}</Screen>;
}

export function Header({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stack = Boolean(right) && (width - 2 * spacing.md) / fontScale < 270;
  return <View style={[styles.header, stack && styles.stackedHeader]}>
    <View style={!stack && styles.headerText}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
    {right}
  </View>;
}

export function Button({ label, onPress, variant = 'primary', disabled = false, busy = false, icon, testID, accessibilityLabel = label }: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  busy?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
  testID?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const variants = useVariantStyles();
  const textColor = { primary: colors.onAction, secondary: colors.action, ghost: colors.ink, danger: colors.danger };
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
      {busy ? <ActivityIndicator accessible={false} importantForAccessibility="no" color={textColor[variant]} size="small" />
        : icon ? <Ionicons accessible={false} name={icon} size={20} color={textColor[variant]} /> : null}
      <Text style={[typography.button, { color: textColor[variant], flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

export function Input({ style, multiline, ...props }: TextInputProps) {
  const styles = useStyles();
  const colors = useColors();
  const keyboardAppearance = useColorScheme() === 'dark' ? 'dark' : 'light';
  return <TextInput keyboardAppearance={keyboardAppearance} placeholderTextColor={colors.muted} multiline={multiline}
    style={[styles.input, multiline && styles.multiline, style]} {...props} />;
}

export function TextField({ label, ...props }: TextInputProps & { label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Input accessibilityLabel={label} {...props} />
    </View>
  );
}

export function VerificationCodeField({ onChangeText, ...props }: TextInputProps) {
  return <TextField label="Verification code" autoComplete="one-time-code" keyboardType="number-pad"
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
      <Switch accessible={false} pointerEvents="none" value={value} disabled={disabled}
        ios_backgroundColor={colors.line} trackColor={{ false: colors.line, true: colors.action }} />
    </Pressable>
  );
}

type NoticeAction = { label: string; onPress: () => void };

function useNoticeAnnouncement(message: string, urgent: boolean) {
  const focused = useIsFocused();
  useEffect(() => {
    if (Platform.OS === 'ios' && focused && message) {
      AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: !urgent });
    }
  }, [focused, message, urgent]);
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
      {action ? <Button {...action} variant="ghost" /> : null}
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
  secondary: { borderWidth: 1, borderColor: colors.action },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft }
}));

const useStyles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  fill: { flex: 1 },
  scrollContent: { paddingBottom: spacing.sm },
  header: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  stackedHeader: { flexDirection: 'column', alignItems: 'stretch' },
  headerText: { flex: 1 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.body, color: colors.muted, marginTop: 4 },
  button: { minHeight: 48, borderRadius: 8, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, flexDirection: 'row', gap: spacing.xs, alignItems: 'center', justifyContent: 'center', marginVertical: 3 },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },
  field: { marginBottom: spacing.md },
  fieldLabel: { ...typography.caption, color: colors.ink, marginBottom: 7 },
  input: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, paddingHorizontal: spacing.sm, color: colors.ink, fontSize: 16 },
  multiline: { minHeight: 100, paddingVertical: spacing.sm, textAlignVertical: 'top' },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggleLabel: { ...typography.body, color: colors.ink, fontWeight: '700' },
  toggleDetail: { ...typography.caption, color: colors.muted },
  notice: { borderLeftWidth: 2, marginVertical: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, alignItems: 'flex-start' },
  errorNotice: { borderLeftColor: colors.danger, backgroundColor: colors.dangerSoft },
  infoNotice: { borderLeftColor: colors.action, backgroundColor: colors.actionSoft },
  noticeText: { ...typography.body, color: colors.ink },
  noticeErrorText: { color: colors.danger },
  errorState: { gap: spacing.sm, alignItems: 'flex-start', paddingVertical: spacing.md },
  card: { paddingVertical: spacing.sm, marginBottom: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line },
}));
