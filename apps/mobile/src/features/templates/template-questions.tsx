import { Text, View } from 'react-native';
import { FormSection } from '@/design-system/ui';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

export function TemplateQuestions({ prompts }: { prompts: string[] }) {
  const styles = useStyles();
  return <FormSection title="Questions in this set"><View>
    {prompts.map((prompt, index) => <View key={index} accessible
      accessibilityLabel={`Question ${index + 1}, ${prompt}`}
      style={[styles.row, index > 0 && styles.divider]}>
      <Text style={styles.number}>{index + 1}.</Text>
      <Text style={styles.prompt}>{prompt}</Text>
    </View>)}
  </View></FormSection>;
}

const useStyles = themedStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.line },
  number: { ...typography.item, color: colors.action, minWidth: 24 },
  prompt: { ...typography.body, color: colors.ink, flex: 1 },
}));
