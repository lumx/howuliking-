import { recordedRounds } from './recorded-rounds';
import { Pressable, Text, View } from 'react-native';
import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { PosterHalftone, Sticker } from '@/design-system/art';
import { GalleryIcon, iconButtonSize, OptionsButton, useContentWidth } from '@/design-system/ui';
import { TemplateThumbnail } from '@/features/templates/template-art';
import { templateColors, radius, spacing, themedStyles, typography } from '@/design-system/tokens';

export const templatePositions = [1, 2, 3] as const;
export type TemplatePosition = typeof templatePositions[number];

type HighlightAction = { label: string; onPress: () => void };

type HighlightProps = PropsWithChildren<{
  position?: TemplatePosition;
  template: ComponentProps<typeof TemplateThumbnail>['template'];
  title: string;
  detail: ReactNode;
  useCount?: number;
  showMedal?: boolean;
  expanded?: boolean;
  discovery?: boolean;
  preview?: HighlightAction & { options?: HighlightAction; disabled?: boolean; trailingAction?: ReactNode };
}>;

const medals = {
  1: { sticker: 'gold-medal', paper: '#FCEDBA', edge: '#CCAA61', thumbnail: '#F6D778' },
  2: { sticker: 'silver-medal', paper: '#E5EBF5', edge: '#A9B6CA', thumbnail: '#CDD9EB' },
  3: { sticker: 'bronze-medal', paper: '#F5DCCD', edge: '#C1927A', thumbnail: '#E9BDA4' },
} as const;
const libraryPaper = { paper: '#E4EFFA', edge: '#A1B8D1', thumbnail: '#CBDFF2' };
const artworkSizes = { 1: 64, 2: 48, 3: undefined } as const;
const { posterInk } = templateColors;
const chevronSize = 16;

export function templatePosterInk(position?: TemplatePosition) {
  return position === undefined ? undefined : posterInk;
}

export function TemplateHighlight({ position, template, title, detail, useCount, showMedal = true, expanded, discovery = false, preview, children }: HighlightProps) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  const compact = textWidth < 255;
  const options = preview?.options;
  const trailingAction = preview?.trailingAction;
  const libraryPreview = Boolean(preview && expanded === undefined);
  const cornerAction = Boolean(trailingAction);
  const edgeChevron = Boolean(preview && (discovery || cornerAction));
  const inlineChevron = compact && !discovery && !preview;
  const trailingChevron = !libraryPreview && !inlineChevron && !edgeChevron;
  const medal = showMedal && position && useCount ? medals[position] : undefined;
  const palette = medal ?? libraryPaper;
  const rowStyle = !position ? styles.personal : position === 1 ? styles.first : position === 2 ? styles.second : styles.third;
  const chevron = <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'}
    size={chevronSize} color={posterInk} />;

  const content = <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={preview ? onLayout : undefined}
    style={[styles.content, position === 3 ? styles.thirdPadding : styles.bannerPadding,
      libraryPreview && styles.previewContent, edgeChevron && styles.withEdgeChevron]}>
    <View style={styles.copy}>
      {position && useCount !== undefined && <View style={styles.labelRow}>
        {medal && <Sticker kind={medal.sticker} size={28} />}
        <Text style={styles.useCount}>{recordedRounds(useCount)}</Text>
        {inlineChevron && chevron}
      </View>}
      <View style={styles.labelRow}>
        <Text style={[styles.title, position === 1 ? styles.heroTitle : position === 2 && styles.bannerTitle]}>{title}</Text>
        {inlineChevron && useCount === undefined && chevron}
      </View>
      {typeof detail === 'string' ? <Text style={styles.detail}>{detail}</Text> : detail}
      {children}
    </View>
    {(!compact || trailingChevron) && <View style={styles.trailing}>
      {!compact && <TemplateThumbnail template={template} size={position ? artworkSizes[position] : 40}
        backingColor={palette.thumbnail} />}
      {trailingChevron && chevron}
    </View>}
  </View>;

  return <View onLayout={preview ? undefined : onLayout} style={[styles.row, rowStyle,
    styles.poster, { backgroundColor: palette.paper, borderColor: palette.edge },
    cornerAction && position !== 1 && styles.rowWithCornerAction, libraryPreview && styles.libraryRow]}>
    <PosterHalftone />
    {preview ? <Pressable accessibilityRole="button" accessibilityLabel={preview.label}
      accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: preview.disabled }}
      onPress={preview.onPress} disabled={preview.disabled}
      style={({ pressed }) => [styles.preview, pressed && styles.pressed]}>
      {content}
      {(edgeChevron || libraryPreview) && <View pointerEvents="none" style={[styles.previewIndicator, libraryPreview && styles.libraryChevron]}>{chevron}</View>}
    </Pressable> : content}
    {cornerAction && <View style={styles.cornerAction}>{trailingAction}</View>}
    {options && <View style={styles.options}>
      <View pointerEvents="none" style={styles.optionsBacking} />
      <OptionsButton {...options} color={posterInk} />
    </View>}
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

const useStyles = themedStyles(() => ({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  content: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preview: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center' },
  previewIndicator: { width: iconButtonSize, alignItems: 'center' },
  libraryChevron: { width: 24 },
  edgeChevron: { width: iconButtonSize, alignSelf: 'stretch', minHeight: iconButtonSize, alignItems: 'center', justifyContent: 'center' },
  rowWithCornerAction: { minHeight: iconButtonSize * 2 + chevronSize },
  cornerAction: { position: 'absolute', top: 0, end: 0, zIndex: 1 },
  pressed: { backgroundColor: 'rgba(33,30,40,0.10)' },
  options: { alignItems: 'center', justifyContent: 'center' },
  optionsBacking: { position: 'absolute', width: 32, height: 32, borderRadius: 16, backgroundColor: libraryPaper.thumbnail },
  libraryRow: { paddingEnd: spacing.xs },
  bannerPadding: { padding: 12 },
  thirdPadding: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  previewContent: { paddingEnd: 0 },
  withEdgeChevron: { paddingEnd: spacing.xs },
  poster: { borderRadius: radius.surface, borderWidth: 1 },
  personal: { minHeight: 80 },
  first: { minHeight: 128 },
  second: { minHeight: 96 },
  third: { minHeight: 64 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  useCount: { ...typography.caption, color: posterInk, fontWeight: '700', flex: 1 },
  copy: { minWidth: 0, flex: 1, gap: spacing.xs },
  title: { ...typography.item, color: posterInk, flex: 1 },
  heroTitle: { ...typography.heading, fontWeight: '800' },
  bannerTitle: { ...typography.section },
  detail: { ...typography.caption, color: posterInk },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));
