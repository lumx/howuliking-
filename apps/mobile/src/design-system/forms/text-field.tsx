import { type FieldProps, FormField } from './form-field';
import { type NativeInputProps, Input } from './input';

export function TextField({ label, hint, required, error, spaceAfter, ...props }: NativeInputProps & FieldProps) {
  return <FormField label={label} hint={hint} required={required} error={error} spaceAfter={spaceAfter}>
    <Input accessibilityLabel={required ? `${label} (required)` : label} accessibilityHint={error || hint}
      invalid={Boolean(error)} {...props} />
  </FormField>;
}
