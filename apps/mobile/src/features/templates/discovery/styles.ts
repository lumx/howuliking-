import { iconButtonSize } from '@/design-system/ui';
import { listRowInsets, radius, spacing, themedStyles, typography } from '@/design-system/tokens';
import { filterStarSize } from './constants';

export const useStyles = themedStyles(colors => ({
  content: { paddingBottom: spacing.lg },
  questionScreen: { paddingTop: spacing.sm },
  card: { paddingVertical: spacing.sm, gap: spacing.xs },
  listCard: listRowInsets,
  openCard: { backgroundColor: colors.paper, borderRadius: radius.surface, marginVertical: spacing.sm,
    paddingTop: 0, paddingBottom: spacing.sm, borderWidth: 1, borderColor: colors.line },
  creator: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  summaryRow: { flexDirection: 'row', alignItems: 'center' },
  summary: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: iconButtonSize },
  pressed: { backgroundColor: colors.inset },
  sortDescription: { ...typography.caption, color: colors.muted, marginTop: spacing.sm, minHeight: 2 * typography.caption.lineHeight },
  previewInset: { paddingHorizontal: spacing.sm },
  metadata: { gap: spacing.sm },
  detailRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: spacing.xs },
  rating: { flexWrap: 'wrap', flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  shrink: { minWidth: 0, flexShrink: 1 },
  filterStars: { flexDirection: 'row', gap: 1 },
  halfStar: { position: 'absolute', top: 0, start: 0, width: filterStarSize / 2, overflow: 'hidden', alignItems: 'flex-start' },
  ratingAction: { ...typography.body, color: colors.action, fontWeight: '700' },
  expandedContent: { gap: spacing.md, marginVertical: spacing.sm },
  expandedActions: { gap: spacing.xs },
  fill: { flex: 1, minWidth: 0, gap: spacing.xs }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  heading: { color: colors.ink, ...typography.item }, body: { color: colors.ink, ...typography.body },
  meta: { color: colors.muted, ...typography.caption },
}));
