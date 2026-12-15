import { type PropsWithChildren } from 'react';
import { Text, View } from 'react-native';
import { FieldError } from '../feedback/field-error';
import { themedStyles, spacing, typography } from '../tokens';

export type FieldProps = { label: string; hint?: string; required?: boolean; error?: string; spaceAfter?: boolean };

export function FormField({ label, required, hint, error, spaceAfter = true, children }: PropsWithChildren<FieldProps>) {
  const styles = useStyles();
  return (
    <View style={spaceAfter ? styles.field : undefined}>
      <Text style={styles.fieldLabel}>{label}{required ? ' (required)' : ''}</Text>
      {children}
      {error ? <FieldError message={error} /> : hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

const useStyles = themedStyles(colors => ({
  field: { marginBottom: spacing.md },
  fieldHint: { ...typography.caption, color: colors.muted, marginTop: spacing.xs },
  fieldLabel: { ...typography.caption, fontWeight: '700', color: colors.ink, marginBottom: spacing.sm },
}));
