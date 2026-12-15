import { type NativeInputProps } from './input';
import { TextField } from './text-field';

export function VerificationCodeField({ reviewPassword, onChangeText, label = 'Verification code', ...props }: NativeInputProps & {
  label?: string; error?: string; reviewPassword?: boolean;
}) {
  if (reviewPassword) return <TextField label="Reviewer password" secureTextEntry autoCapitalize="none"
    autoComplete="current-password" autoCorrect={false} onChangeText={onChangeText} {...props} />;
  return <TextField label={label} autoComplete="one-time-code" keyboardType="number-pad"
    onChangeText={(value) => onChangeText?.(value.replace(/\D/g, '').slice(0, 6))} {...props} />;
}
