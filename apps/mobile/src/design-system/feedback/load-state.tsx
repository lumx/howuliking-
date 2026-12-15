import { ActivityIndicator, Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '../tokens';

export function LoadingState({ message, fill }: { message: string; fill?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return <View style={[styles.loading, fill && styles.fill]}>
    <ActivityIndicator accessible={false} color={colors.action} />
    <Text accessibilityLiveRegion="polite" style={styles.label}>{message}</Text>
  </View>;
}

export function EmptyState({ message }: { message: string }) {
  const styles = useStyles();
  return <Text accessibilityLiveRegion="polite" style={[styles.label, styles.empty]}>{message}</Text>;
}

const useStyles = themedStyles(colors => ({
  loading: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.md },
  empty: { padding: spacing.lg },
  fill: { flex: 1 },
  label: { ...typography.body, color: colors.muted, textAlign: 'center' },
}));
