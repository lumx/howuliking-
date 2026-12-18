import { type ComponentProps, useState } from 'react';
import { TextInput, useColorScheme } from 'react-native';
import { themedStyles, useColors, radius, spacing, typography } from '../tokens';

export const fieldBorderWidth = 1;

export type NativeInputProps = ComponentProps<typeof TextInput>;

export function Input({ style, multiline, invalid, onFocus, onBlur, ...props }: NativeInputProps & { invalid?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const keyboardAppearance = useColorScheme() === 'dark' ? 'dark' : 'light';
  const [focused, setFocused] = useState(false);
  return <TextInput keyboardAppearance={keyboardAppearance} placeholderTextColor={colors.muted} multiline={multiline}
    underlineColorAndroid="transparent" onFocus={event => { setFocused(true); onFocus?.(event); }}
    onBlur={event => { setFocused(false); onBlur?.(event); }}
    style={[styles.inputFrame, styles.input, multiline && styles.multiline, style, focused && styles.focusedInput, invalid && styles.invalidInput]} {...props} />;
}

const useStyles = themedStyles(colors => ({
  focusedInput: { borderColor: colors.action },
  invalidInput: { borderColor: colors.yellow },
  inputFrame: { minHeight: 48, borderRadius: radius.control, borderWidth: fieldBorderWidth, borderColor: colors.inputOutline,
    backgroundColor: colors.paper, paddingHorizontal: spacing.md },
  input: { ...typography.body, paddingVertical: spacing.sm, color: colors.ink, textAlignVertical: 'center' },
  multiline: { minHeight: 100, textAlignVertical: 'top' },
}));
