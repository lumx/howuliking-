import { type PropsWithChildren } from 'react';
import { Text, View } from 'react-native';
import { Divider } from '../primitives/divider';
import { themedStyles, spacing, typography } from '../tokens';

export function FormSection({ title, divided = true, children }: PropsWithChildren<{ title?: string; divided?: boolean }>) {
  const styles = useStyles();
  return <View style={styles.formSection}>
    {divided && <Divider />}
    {title && <Text accessibilityRole="header" dynamicTypeRamp="title3" style={styles.sectionTitle}>{title}</Text>}
    {children}
  </View>;
}

const useStyles = themedStyles(colors => ({
  sectionTitle: { ...typography.section, color: colors.ink },
  formSection: { gap: spacing.md },
}));
