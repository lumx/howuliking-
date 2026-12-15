import { StyleSheet } from 'react-native';
import { iconButtonSize } from '@/design-system/ui';
import { listRowInsets, themedStyles, spacing, typography } from '@/design-system/tokens';

export const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.lg },
  segments: { marginBottom: spacing.md },
  startersHeader: { marginTop: spacing.md, gap: spacing.sm, marginBottom: spacing.sm },
  startersHeading: { ...typography.section, color: colors.ink },
  selection: { alignItems: 'flex-end' },
  highlightRow: { paddingVertical: spacing.sm },
  template: { flex: 1, minHeight: iconButtonSize, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center' },
  templateSummary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewIndicator: { width: iconButtonSize, alignItems: 'center' },
  templateRow: { ...listRowInsets, flexDirection: 'row', alignItems: 'center' },
  pressed: { opacity: 0.7 },
  editorIntro: { gap: spacing.lg },
  manageDanger: { marginTop: spacing.sm, gap: spacing.sm },
  previewContent: { gap: spacing.lg },
  previewTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewHeading: { flex: 1, minWidth: 0 },
  previewMetadata: { gap: spacing.sm },
  previewDetails: { ...typography.caption, color: colors.muted },
  prompt: { flexDirection: 'row', alignItems: 'baseline', minHeight: 44, gap: spacing.sm, paddingVertical: spacing.sm },
  promptDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  promptText: { ...typography.body, flex: 1, color: colors.ink },
  promptNumber: { ...typography.body, color: colors.ink, fontWeight: '700' },
  copyColumn: { flex: 1, minWidth: 0, gap: spacing.xs },
  cardTitle: { color: colors.ink, ...typography.item },
  count: { ...typography.caption, color: colors.muted },
}));
