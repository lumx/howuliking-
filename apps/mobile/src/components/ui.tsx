import { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleProp, Text, TextInput, TextInputProps, View, ViewStyle, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { themedStyles, useColors, spacing, typography } from '@/theme';

export function Screen({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return <SafeAreaView edges={['top', 'left', 'right']} style={[styles.screen, style]}>{children}</SafeAreaView>;
}

export function Header({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.header}><View style={styles.headerText}><Text accessibilityRole="header" style={styles.title}>{title}</Text>{subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}</View>{right}</View>;
}

export function Button({ label, onPress, variant = 'primary', disabled = false, icon }: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
}) {
  const styles = useStyles();
  const colors = useColors();
  const variants = useVariantStyles();
  const textColor = { primary: colors.paper, secondary: colors.coral, ghost: colors.ink, danger: colors.danger };
  return (
    <Pressable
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

export function TextField({ label, ...props }: TextInputProps & { label: string }) {
  const styles = useStyles();
  const colors = useColors();
  const keyboardAppearance = useColorScheme() === 'dark' ? 'dark' : 'light';
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput accessibilityLabel={label} keyboardAppearance={keyboardAppearance} placeholderTextColor={colors.muted} style={styles.input} {...props} /></View>;
}

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Pill({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: 'neutral' | 'coral' | 'green' }>) {
  const styles = useStyles();
  return <View style={[styles.pill, tone === 'coral' && styles.pillCoral, tone === 'green' && styles.pillGreen]}><Text style={styles.pillText}>{children}</Text></View>;
}

export function Avatar({ label, color }: { label: string; color?: string }) {
  const styles = useStyles();
  const colors = useColors();
  return <View style={[styles.avatar, { backgroundColor: color ?? colors.coral }]}><Text style={styles.avatarText}>{label.slice(0, 1).toUpperCase()}</Text></View>;
}

export function Stars({ value, size = 18, interactive = false, onChange }: { value: number; size?: number; interactive?: boolean; onChange?: (value: number) => void }) {
  const styles = useStyles();
  const colors = useColors();
  return <View style={styles.stars} accessibilityLabel={`${value} out of 5 stars`} accessibilityRole={interactive ? 'adjustable' : 'image'}>{[1, 2, 3, 4, 5].map((star) => <Pressable key={star} disabled={!interactive} onPress={() => onChange?.(star)} accessibilityLabel={`${star} stars`} accessibilityRole={interactive ? 'button' : undefined}><Text style={{ fontSize: size, color: star <= value ? colors.yellow : colors.starEmpty }}>★</Text></Pressable>)}</View>;
}

const useVariantStyles = themedStyles((colors) => ({
  primary: { backgroundColor: colors.ink },
  secondary: { backgroundColor: colors.coralSoft },
  ghost: { backgroundColor: 'transparent' },
  danger: { backgroundColor: colors.dangerSoft }
}));

const useStyles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.canvas, paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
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
  card: { backgroundColor: colors.paper, borderRadius: 22, padding: spacing.md, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.line },
  pill: { alignSelf: 'flex-start', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.line },
  pillCoral: { backgroundColor: colors.coralSoft },
  pillGreen: { backgroundColor: colors.greenSoft },
  pillText: { ...typography.caption, color: colors.ink },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '800', color: colors.paper },
  stars: { flexDirection: 'row', gap: 2, alignItems: 'center' }
}));
