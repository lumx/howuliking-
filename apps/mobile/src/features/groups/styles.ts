import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

export const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.sm },
  memberSection: { marginTop: spacing.lg },
  actions: { marginTop: spacing.md },
  editor: { flex: 1 },
  tile: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, overflow: 'hidden', backgroundColor: colors.paper,
    borderWidth: 1, borderColor: colors.line, borderRadius: 10, minHeight: 72, paddingStart: 14, paddingEnd: 14, paddingVertical: 12, marginVertical: 4 },
  createAction: { alignSelf: 'flex-start', marginBottom: spacing.sm },
  pressed: { opacity: 0.72 },
  tileCopy: { flex: 1 },
  groupName: { ...typography.section, letterSpacing: -0.55, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
  member: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7, minHeight: 53 },
  memberName: { ...typography.item, color: colors.ink },
}));
