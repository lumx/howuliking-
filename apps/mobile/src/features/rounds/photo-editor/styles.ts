import { StyleSheet } from 'react-native';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

export const useStyles = themedStyles(colors => ({
  editor: { gap: spacing.xs },
  draftPreview: { alignItems: 'center' },
  editAction: { position: 'absolute', end: spacing.sm, bottom: spacing.sm },
  compact: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: spacing.xs },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  title: { ...typography.button, color: colors.ink },
  stage: { alignSelf: 'center' },
  hint: { ...typography.caption, color: colors.muted },
  panel: { gap: spacing.xs, paddingTop: spacing.xs },
  previews: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.xs },
  preview: { flex: 1, minHeight: 48, minWidth: 112, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  previewStack: { flexDirection: 'column', alignItems: 'flex-start' },
  previewLabel: { ...typography.caption, flexShrink: 1, color: colors.muted },
  palette: { flexDirection: 'row', flexWrap: 'wrap' },
  swatchTouch: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  swatchRing: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
    borderColor: 'transparent', borderWidth: 2 },
  swatch: { width: 24, height: 24, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.muted },
}));
