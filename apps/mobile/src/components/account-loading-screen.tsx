import { ActivityIndicator, Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { Screen } from './ui';

export function AccountLoadingScreen({ message = 'Loading your account…' }: { message?: string }) {
  const colors = useColors();
  const styles = useStyles();
  return <Screen>
    <View style={styles.loading}>
      <ActivityIndicator accessible={false} color={colors.action} />
      <Text accessibilityLiveRegion="polite" style={styles.label}>{message}</Text>
    </View>
  </Screen>;
}

const useStyles = themedStyles(colors => ({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  label: { ...typography.body, color: colors.muted },
}));
