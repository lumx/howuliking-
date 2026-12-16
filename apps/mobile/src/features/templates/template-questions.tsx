import { StyleSheet, Text, View } from 'react-native';
import { FormSection } from '@/design-system/ui';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

export function TemplateQuestions({ prompts, compact }: { prompts: string[]; compact?: boolean }) {
  const styles = useStyles();
  return <FormSection title="Questions in this set"><View>
    {prompts.map((prompt, index) => <View key={index}
      style={[styles.row, !compact && styles.full, index < prompts.length - 1 && styles.divider]}
      accessible accessibilityLabel={`Question ${index + 1}, ${prompt}`}>
      <Text style={styles.prompt}>{prompt}</Text>
      <Text style={compact ? styles.heading : styles.number}>{index + 1}</Text>
    </View>)}
  </View></FormSection>;
}

const useStyles = themedStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm },
  full: { minHeight: 44 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  prompt: { ...typography.body, flex: 1, color: colors.ink },
  number: { ...typography.body, color: colors.ink, fontWeight: '700' },
  heading: { ...typography.item, color: colors.ink },
}));
