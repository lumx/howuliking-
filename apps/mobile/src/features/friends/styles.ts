import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

export const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  addAction: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  tabs: { flexDirection: 'row', marginBottom: spacing.sm },
  request: { ...listRowInsets, paddingVertical: spacing.md },
  friend: { ...listRowInsets, minHeight: 53, paddingVertical: 2, justifyContent: 'center' },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  friendCopy: { flex: 1, minWidth: 0 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted },
  result: { ...listRowInsets, paddingVertical: spacing.sm, gap: spacing.xs },
  resultRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm },
  stackedResult: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch', gap: spacing.xs },
  resultPerson: { flex: 1, flexDirection: 'row', minWidth: 140 },
  searchHint: { ...typography.caption, color: colors.muted, marginTop: -spacing.sm, marginBottom: spacing.lg },
  status: { ...typography.caption, color: colors.ink, marginBottom: spacing.sm },
  requestActions: { marginTop: spacing.sm },
  outgoingActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginStart: 40 + spacing.sm },
  empty: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
}));
