import { View } from 'react-native';
import { themedStyles } from '../tokens';

export const dividerWidth = 1;

export function Divider() {
  const styles = useStyles();
  return <View style={styles.divider} pointerEvents="none" importantForAccessibility="no" />;
}

const useStyles = themedStyles(colors => ({
  divider: { height: dividerWidth, backgroundColor: colors.line },
}));
