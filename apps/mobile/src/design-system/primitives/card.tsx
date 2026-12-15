import { type PropsWithChildren } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { themedStyles, spacing } from '../tokens';

export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

const useStyles = themedStyles(() => ({
  card: { paddingVertical: spacing.sm, marginBottom: spacing.sm },
}));
