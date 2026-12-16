import { Text, View } from 'react-native';
import { Button } from '../primitives/button';
import { themedStyles, spacing, typography } from '../tokens';

export function SearchEmpty({ message, onClear, disabled, clearLabel = 'Clear search' }: { message: string; onClear: () => void; disabled?: boolean; clearLabel?: string }) {
  const styles = useStyles();
  return <View style={styles.searchEmpty}>
    <Text accessibilityLiveRegion="polite" style={styles.searchEmptyMessage}>{message}</Text>
    <Button label={clearLabel} variant="secondary" onPress={onClear} disabled={disabled} />
  </View>;
}

const useStyles = themedStyles(colors => ({
  searchEmpty: { gap: spacing.sm, paddingTop: spacing.xs },
  searchEmptyMessage: { ...typography.body, color: colors.muted },
}));
