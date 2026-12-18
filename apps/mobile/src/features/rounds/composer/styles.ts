import { themedStyles, radius, spacing, typography } from '@/design-system/tokens';

export const roundPhotoAspectRatio = 1.8;

export const useStyles = themedStyles((colors) => ({
  previewSections: { gap: spacing.sm },
  previewMedia: { gap: spacing.sm },
  previewQuestions: { gap: spacing.sm },
  previewMediaActions: { alignItems: 'flex-start' },
  sendActions: { marginTop: spacing.lg },
  photoProgressOverlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  loadingPhoto: { width: '100%', height: '100%', borderRadius: radius.surface },
  previewPhoto: { width: '100%', aspectRatio: roundPhotoAspectRatio, alignItems: 'center', justifyContent: 'center' },
  momentSections: { gap: spacing.md, marginBottom: spacing.sm },
  photoActions: { backgroundColor: colors.inset, borderRadius: radius.control, padding: spacing.xs },
  photoField: { gap: spacing.sm },
  photoChoice: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  photoLabel: { ...typography.caption, fontWeight: '700', color: colors.ink },
  selectedPhoto: { width: 76, height: 76, borderRadius: radius.control, overflow: 'hidden', backgroundColor: colors.inset, alignItems: 'center', justifyContent: 'center' },
  heading: { ...typography.heading, color: colors.ink },
  questionsSection: { gap: spacing.sm },
  reviewSummary: { ...typography.section, color: colors.ink, marginBottom: spacing.xs },
  audienceTitle: { ...typography.heading, flex: 1, color: colors.ink },
  audiencePhoto: { marginBottom: spacing.md },
  audienceLayout: { flex: 1 },
  measuredFooter: { flexShrink: 0 },
  caption: { ...typography.caption, color: colors.muted },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink },
}));
