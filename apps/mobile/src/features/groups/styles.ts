import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

export const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  memberSection: { marginTop: spacing.lg },
  actions: { marginTop: spacing.md },
  editor: { flex: 1 },
  createAction: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  tileCopy: { flex: 1 },
  detail: { ...typography.caption, color: colors.muted },
  member: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, minHeight: 53 },
  memberName: { ...typography.item, color: colors.ink },
}));
