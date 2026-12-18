import { Text, View } from 'react-native';
import { radius, spacing, themedStyles, typography } from '@/design-system/tokens';

export function DirectorySkeleton({ more = false }: { more?: boolean }) {
  const styles = useStyles();
  return <View style={styles.group}>
    <Text accessibilityLiveRegion="polite" style={styles.status}>
      {more ? 'Loading more templates' : 'Loading templates'}
    </Text>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.group}>
      {Array.from({ length: more ? 2 : 3 }, (_, index) => <View key={index}
        style={[styles.row, !more && styles.highlight]}>
        <View style={styles.lines}>
          <View style={[styles.line, styles.title]} />
          <View style={[styles.line, styles.detail]} />
          {!more && <View style={[styles.line, styles.action]} />}
        </View>
        <View style={[styles.thumbnail, !more && styles.highlightThumbnail]} />
      </View>)}
    </View>
  </View>;
}

const useStyles = themedStyles(colors => ({
  group: { gap: spacing.sm },
  status: { ...typography.caption, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, gap: spacing.md },
  highlight: { backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, borderRadius: radius.surface },
  lines: { flex: 1, gap: spacing.sm },
  line: { height: 10, borderRadius: radius.control, backgroundColor: colors.inset },
  title: { width: '75%', height: 16 },
  detail: { width: '60%' },
  action: { width: '40%' },
  thumbnail: { width: 32, height: 32, borderRadius: radius.control, backgroundColor: colors.inset },
  highlightThumbnail: { width: 48, height: 48 },
}));
