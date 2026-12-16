import { Pressable, Text, View } from 'react-native';
import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { PosterHalftone, Sticker } from '@/design-system/art';
import { GalleryIcon, iconButtonSize, OptionsButton, useContentWidth } from '@/design-system/ui';
import { TemplateThumbnail } from '@/features/templates/template-art';
import { templateColors, radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

export const templatePositions = [1, 2, 3] as const;
export type TemplatePosition = typeof templatePositions[number];

type HighlightAction = { label: string; onPress: () => void };

type HighlightProps = PropsWithChildren<{
  position: TemplatePosition;
  template: ComponentProps<typeof TemplateThumbnail>['template'];
  title: string;
  detail: ReactNode;
  useCount?: number;
  expanded?: boolean;
  discovery?: boolean;
  preview?: HighlightAction & { options?: HighlightAction; disabled?: boolean; trailingAction?: ReactNode };
}>;

const medals = {
  1: { sticker: 'gold-medal', paper: '#FCEDBA', edge: '#CCAA61' },
  2: { sticker: 'silver-medal', paper: '#E5EBF5', edge: '#A9B6CA' },
  3: { sticker: 'bronze-medal', paper: '#F5DCCD', edge: '#C1927A' },
} as const;
const libraryPaper = { paper: '#E4EFFA', edge: '#A1B8D1' };
const artworkSizes = { 1: 64, 2: 48, 3: undefined } as const;
const { posterInk } = templateColors;
const chevronSize = 16;

export function templatePosterInk(position: TemplatePosition | undefined, useCount?: number) {
  return position !== undefined && (position !== 3 || useCount !== undefined) ? posterInk : undefined;
}

export function TemplateHighlight({ position, template, title, detail, useCount, expanded, discovery = false, preview, children }: HighlightProps) {
  const styles = useStyles();
  const colors = useColors();
  const { onLayout, textWidth } = useContentWidth();
  const compact = textWidth < 255;
  const options = preview?.options;
  const trailingAction = preview?.trailingAction;
  const libraryPreview = Boolean(preview && expanded === undefined);
  const cornerAction = Boolean(trailingAction);
  const edgeChevron = Boolean(preview && (discovery || cornerAction));
  const inlineChevron = compact && !discovery && !preview;
  const trailingChevron = !libraryPreview && !inlineChevron && !edgeChevron;
  const ink = templatePosterInk(position, useCount);
  const palette = useCount === undefined ? libraryPaper : medals[position];
  const hasCover = Boolean(template.coverId || template.localCover);
  const rowStyle = libraryPreview && !hasCover && position !== 3 ? styles.textHighlight : position === 1 ? styles.first : position === 2 ? styles.second : styles.third;
  const chevron = <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'}
    size={chevronSize} color={ink ?? colors.muted} />;

  const content = <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={preview ? onLayout : undefined}
    style={[styles.content, position === 3 ? styles.thirdPadding : styles.bannerPadding,
      libraryPreview && styles.previewContent, edgeChevron && styles.withEdgeChevron]}>
    <View style={styles.copy}>
      {useCount !== undefined && <View style={styles.labelRow}>
        <Sticker kind={medals[position].sticker} size={28} />
        <Text style={[styles.useCount, ink && styles.posterText]}>
          {useCount.toLocaleString()} measured {useCount === 1 ? 'use' : 'uses'}
        </Text>
        {inlineChevron && chevron}
      </View>}
      <View style={styles.labelRow}>
        <Text style={[styles.title, position === 1 ? styles.heroTitle : position === 2 && styles.bannerTitle,
          ink && styles.posterText]}>{title}</Text>
        {inlineChevron && useCount === undefined && chevron}
      </View>
      {typeof detail === 'string' ? <Text style={[styles.detail, ink && styles.posterText]}>{detail}</Text> : detail}
      {children}
    </View>
    {((!compact && hasCover) || trailingChevron) && <View style={styles.trailing}>
      {!compact && <TemplateThumbnail template={template} size={artworkSizes[position]} />}
      {trailingChevron && chevron}
    </View>}
  </View>;

  return <View onLayout={preview ? undefined : onLayout} style={[styles.row, rowStyle,
    ink && styles.poster, ink && { backgroundColor: palette.paper, borderColor: palette.edge },
    cornerAction && position !== 1 && styles.rowWithCornerAction, libraryPreview && styles.libraryRow]}>
    {ink && <PosterHalftone />}
    {preview ? <Pressable accessibilityRole="button" accessibilityLabel={preview.label}
      accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: preview.disabled }}
      onPress={preview.onPress} disabled={preview.disabled}
      style={({ pressed }) => [styles.preview, pressed && styles.pressed]}>
      {content}
      {(edgeChevron || (libraryPreview && !options)) && <View pointerEvents="none" style={styles.previewIndicator}>{chevron}</View>}
    </Pressable> : content}
    {cornerAction && <View style={styles.cornerAction}>{trailingAction}</View>}
    {options && <OptionsButton {...options} color={ink} />}
  </View>;
}

export function TemplatePreviewChevron({ expanded, color, onPress, disabled }: {
  expanded?: boolean; color: string; onPress: () => void; disabled?: boolean;
}) {
  const styles = useStyles();
  return <Pressable accessible={false} focusable={false} importantForAccessibility="no-hide-descendants"
    disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.edgeChevron, pressed && styles.pressed]}>
    <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={chevronSize} color={color} />
  </Pressable>;
}

const useStyles = themedStyles(colors => ({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  content: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preview: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center' },
  previewIndicator: { width: iconButtonSize, alignItems: 'center' },
  edgeChevron: { width: iconButtonSize, alignSelf: 'stretch', minHeight: iconButtonSize, alignItems: 'center', justifyContent: 'center' },
  rowWithCornerAction: { minHeight: iconButtonSize * 2 + chevronSize },
  cornerAction: { position: 'absolute', top: 0, end: 0, zIndex: 1 },
  pressed: { opacity: 0.7 },
  libraryRow: { paddingEnd: spacing.xs },
  bannerPadding: { padding: 12 },
  thirdPadding: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  previewContent: { paddingEnd: 0 },
  withEdgeChevron: { paddingEnd: spacing.xs },
  poster: { borderRadius: radius.surface, borderWidth: 1 },
  textHighlight: { minHeight: 80 },
  first: { minHeight: 128 },
  second: { minHeight: 96 },
  third: { minHeight: 64, borderRadius: 2 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  useCount: { ...typography.caption, color: colors.muted, fontWeight: '700', flex: 1 },
  copy: { minWidth: 0, flex: 1, gap: spacing.xs },
  title: { ...typography.item, color: colors.ink, flex: 1 },
  heroTitle: { ...typography.heading, fontWeight: '800' },
  bannerTitle: { ...typography.section },
  detail: { ...typography.caption, color: colors.muted },
  posterText: { color: posterInk },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));
