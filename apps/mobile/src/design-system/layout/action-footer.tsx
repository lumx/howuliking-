import { type PropsWithChildren } from 'react';
import { View } from 'react-native';
import { dividerWidth } from '../primitives/divider';
import { themedStyles, spacing } from '../tokens';

export function ActionFooter({ children, pinned }: PropsWithChildren<{ pinned?: boolean }>) {
  const styles = useStyles();
  return <View style={[styles.actionFooter, pinned && styles.pinnedFooter]}>{children}</View>;
}

const useStyles = themedStyles(colors => ({
  actionFooter: { borderTopWidth: dividerWidth, borderTopColor: colors.line, paddingTop: spacing.md, gap: spacing.xs },
  pinnedFooter: { paddingBottom: spacing.sm },
}));
