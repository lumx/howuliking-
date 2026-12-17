import { themedStyles, spacing, typography } from '@/design-system/tokens';

export const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  toolbarAction: { marginVertical: -spacing.xs },
  pickerHint: { ...typography.caption, color: colors.muted, marginBottom: spacing.md },
  segments: { marginBottom: spacing.md },
  highlightRow: { paddingVertical: spacing.xs },
  wrappingField: { minHeight: 48, textAlignVertical: 'center' },
  editorIntro: { gap: spacing.lg },
  manageDanger: { marginTop: spacing.sm, gap: spacing.sm },
  previewContent: { gap: spacing.lg },
  previewTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewHeading: { flex: 1, minWidth: 0 },
  previewMetadata: { gap: spacing.sm },
  description: { ...typography.body, color: colors.ink },
  previewDetails: { ...typography.caption, color: colors.muted },
  cardTitle: { color: colors.ink, ...typography.item },
  count: { ...typography.caption, color: colors.muted },
}));
