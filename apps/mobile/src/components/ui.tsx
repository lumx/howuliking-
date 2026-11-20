import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, TextInput, View, useColorScheme,
  type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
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

export function ScrollScreen({ children, keyboard, contentStyle, footer, ...props }: ScreenProps & {
  keyboard?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  footer?: ReactNode;
}) {
  const styles = useStyles();
  const content = (
    <>
      <ScrollView contentContainerStyle={[styles.scrollContent, contentStyle]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer}
    </>
  );
  return <Screen {...props}>{keyboard ? <KeyboardLayout>{content}</KeyboardLayout> : content}</Screen>;
}

export function Header({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.header}><View style={styles.headerText}><Text accessibilityRole="header" style={styles.title}>{title}</Text>{subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}</View>{right}</View>;
}

export function Button({ label, onPress, variant = 'primary', disabled = false, icon, testID }: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
  testID?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const variants = useVariantStyles();
  const textColor = { primary: colors.paper, secondary: colors.coral, ghost: colors.ink, danger: colors.danger };
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, variants[variant], pressed && styles.pressed, disabled && styles.disabled]}
    >
      {icon ? <Ionicons accessible={false} name={icon} size={20} color={textColor[variant]} /> : null}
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
        ios_backgroundColor={colors.line} trackColor={{ false: colors.line, true: colors.coral }} />
    </Pressable>
  );
}

export function ErrorText({ children, style }: PropsWithChildren<{ style?: StyleProp<TextStyle> }>) {
  const styles = useStyles();
  return children ? <Text accessibilityRole="alert" style={[styles.error, style]}>{children}</Text> : null;
}

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Pill({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: 'neutral' | 'coral' | 'green' }>) {
  const styles = useStyles();
  return <View style={[styles.pill, tone === 'coral' && styles.pillCoral, tone === 'green' && styles.pillGreen]}><Text style={styles.pillText}>{children}</Text></View>;
}

export function Avatar({ label }: { label: string }) {
  const styles = useStyles();
  return <View style={styles.avatar} accessible={false}><Text style={styles.avatarText}>{label.slice(0, 1).toUpperCase()}</Text></View>;
}

const useVariantStyles = themedStyles((colors) => ({
  primary: { backgroundColor: colors.ink },
  secondary: { backgroundColor: colors.coralSoft },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft }
}));

const useStyles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  fill: { flex: 1 },
  scrollContent: { paddingBottom: spacing.lg },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: spacing.lg },
  headerText: { flex: 1 },
  title: { ...typography.title, color: colors.ink },
  subtitle: { ...typography.body, color: colors.muted, marginTop: 4 },
  button: { minHeight: 48, borderRadius: 16, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center', marginVertical: 5 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.4 },
  field: { marginBottom: spacing.md },
  fieldLabel: { ...typography.caption, color: colors.ink, marginBottom: 7 },
  input: { minHeight: 52, borderRadius: 15, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.paper, paddingHorizontal: spacing.md, color: colors.ink, fontSize: 16 },
  multiline: { minHeight: 100, paddingVertical: spacing.sm, textAlignVertical: 'top' },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  toggleLabel: { ...typography.body, color: colors.ink, fontWeight: '700' },
  toggleDetail: { ...typography.caption, color: colors.muted },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.sm },
  card: { backgroundColor: colors.paper, borderRadius: 22, padding: spacing.md, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.line },
  pill: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.line },
  pillCoral: { backgroundColor: colors.coralSoft },
  pillGreen: { backgroundColor: colors.greenSoft },
  pillText: { ...typography.caption, color: colors.ink },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.coral },
  avatarText: { fontSize: 18, fontWeight: '800', color: colors.paper },
}));
