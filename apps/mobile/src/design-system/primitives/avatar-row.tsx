import type { ReactNode } from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { themedStyles, typography } from '../tokens';

/** Shared row geometry for people and other records with a visual leading item. */
export function AvatarRow({ leading, title, detail, style }: {
  leading: ReactNode;
  title: string;
  detail?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.row, style]}>
      {leading}
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  copy: { flex: 1, minWidth: 0 },
  title: { ...typography.item, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
}));
