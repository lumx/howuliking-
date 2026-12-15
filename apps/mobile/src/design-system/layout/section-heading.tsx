import { type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { Divider } from '../primitives/divider';
import { themedStyles, spacing, typography } from '../tokens';

export function SectionHeading({ title, action, divided }: { title: string; action?: ReactNode; divided?: boolean }) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const stack = Boolean(action) && textWidth < 270;
  return <>
    {divided && <Divider />}
    <View onLayout={action ? onLayout : undefined} style={[styles.sectionHeading, stack && styles.sectionStack]}>
      <Text accessibilityRole="header" dynamicTypeRamp="title3" style={[styles.sectionTitle, !stack && styles.fill]}>{title}</Text>
      {action}
    </View>
  </>;
}

const useStyles = themedStyles(colors => ({
  fill: { flex: 1, minWidth: 0 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.xs },
  sectionStack: { flexDirection: 'column', alignItems: 'stretch' },
  sectionTitle: { ...typography.section, color: colors.ink },
}));
