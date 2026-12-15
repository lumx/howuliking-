import { StyleSheet } from 'react-native';
import { iconButtonSize } from '@/design-system/ui';
import { listRowInsets, spacing, themedStyles, typography } from '@/design-system/tokens';
import { filterStarSize } from './constants';

export const useStyles = themedStyles(colors => ({
  content: { paddingBottom: spacing.lg },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  listCard: listRowInsets,
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  summary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: iconButtonSize },
  pressed: { opacity: 0.72 },
  sortDescription: { ...typography.caption, color: colors.muted, marginTop: spacing.sm, minHeight: 2 * typography.caption.lineHeight },
  metadata: { gap: spacing.sm },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  shrink: { minWidth: 0, flexShrink: 1 },
  filterStars: { flexDirection: 'row', gap: 1 },
  halfStar: { position: 'absolute', top: 0, start: 0, width: filterStarSize / 2, overflow: 'hidden', alignItems: 'flex-start' },
  ratingAction: { ...typography.caption, color: colors.action, fontWeight: '700' },
  expandedContent: { gap: spacing.md, marginVertical: spacing.sm },
  expandedActions: { gap: spacing.xs },
  prompt: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm },
  promptDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fill: { flex: 1, minWidth: 0, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
