import { Pressable, Text, View } from 'react-native';
import type { ComponentProps, PropsWithChildren } from 'react';
import { PosterHalftone, Sticker } from '@/components/gallery-art';
import { GalleryIcon } from '@/components/gallery-icon';
import { TemplateThumbnail } from '@/components/template-art';
import { iconButtonSize, OptionsButton, useContentWidth } from '@/components/ui';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';

export const templatePositions = [1, 2, 3] as const;
export type TemplatePosition = typeof templatePositions[number];

type HighlightAction = { label: string; onPress: () => void };

type HighlightProps = PropsWithChildren<{
  position: TemplatePosition;
  template: ComponentProps<typeof TemplateThumbnail>['template'];
  title: string;
  detail: string;
  useCount?: number;
  expanded?: boolean;
  discovery?: boolean;
  preview?: HighlightAction & { options?: HighlightAction };
}>;

const medals = { 1: 'gold-medal', 2: 'silver-medal', 3: 'bronze-medal' } as const;
const artworkSizes = { 1: 84, 2: 52, 3: 32 } as const;
const posterInk = '#211E28';

export function TemplateHighlight({ position, template, title, detail, useCount, expanded, discovery = false, preview, children }: HighlightProps) {
  const styles = useStyles();
  const colors = useColors();
  const { onLayout, textWidth } = useContentWidth();
  const compact = textWidth < 255;
  const options = preview?.options;
  const inlineChevron = compact && !discovery && !preview;
  const trailingChevron = !preview && !inlineChevron;
  const banner = position !== 3;
  const rowStyle = position === 1 ? styles.first : position === 2 ? styles.second : styles.third;
  const padding = position === 1 ? styles.firstPadding : position === 2 ? styles.secondPadding : styles.thirdPadding;
  const discoveryStyle = position === 1 ? styles.discoveryFirst : position === 2 ? styles.discoverySecond : styles.discoveryThird;
  const discoveryHero = discovery && position === 1;
  const chevron = <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'}
    size={16} color={banner ? posterInk : colors.muted} />;

  const content = <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={preview ? onLayout : undefined} style={[styles.content, padding, preview && styles.previewContent]}>
    <View style={styles.copy}>
      {useCount !== undefined && <View style={styles.labelRow}>
        <Sticker kind={medals[position]} size={34} />
        <Text style={[styles.useCount, banner && styles.posterText]}>
          {useCount.toLocaleString()} measured {useCount === 1 ? 'use' : 'uses'}
        </Text>
        {inlineChevron && chevron}
      </View>}
      <View style={styles.labelRow}>
        <Text style={[styles.title, position === 1 ? styles.heroTitle : position === 2 && styles.bannerTitle]}>{title}</Text>
        {inlineChevron && useCount === undefined && chevron}
      </View>
      <Text style={[styles.detail, banner && (discovery ? styles.discoveryPosterDetail : styles.posterText)]}>{detail}</Text>
      {children}
    </View>
    {(!compact || trailingChevron) && <View style={styles.trailing}>
      {!compact && <TemplateThumbnail template={template} size={discoveryHero ? 80 : artworkSizes[position]} />}
      {trailingChevron && chevron}
    </View>}
  </View>;

  return <View onLayout={preview ? undefined : onLayout} style={[styles.row, rowStyle, discovery && discoveryStyle, preview && styles.libraryRow]}>
    {banner && <PosterHalftone />}
    {preview ? <Pressable accessibilityRole="button" accessibilityLabel={preview.label} accessibilityHint="Preview questions"
      onPress={preview.onPress}
      style={({ pressed }) => [styles.preview, pressed && styles.pressed]}>
      {content}
      {!options && <View pointerEvents="none" style={styles.previewIndicator}>{chevron}</View>}
    </Pressable> : content}
    {options && <OptionsButton {...options} color={banner ? posterInk : undefined} />}
  </View>;
}

const useStyles = themedStyles(colors => ({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  content: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preview: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center' },
  previewIndicator: { width: iconButtonSize, alignItems: 'center' },
  pressed: { opacity: 0.7 },
  libraryRow: { paddingEnd: spacing.xs },
  firstPadding: { padding: spacing.md },
  secondPadding: { padding: 12 },
  thirdPadding: { paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  previewContent: { paddingEnd: 0 },
  first: { minHeight: 150, borderRadius: radius.surface, borderWidth: 1,
    borderColor: posterInk, backgroundColor: colors.rose },
  second: { minHeight: 98, borderRadius: radius.control, borderWidth: 1,
    borderColor: posterInk, backgroundColor: colors.lavender },
  third: { minHeight: 64, borderStartWidth: 3, borderStartColor: '#B87649' },
  discoveryFirst: { minHeight: 148 },
  discoverySecond: { minHeight: 114 },
  discoveryThird: { minHeight: 90, borderRadius: 2 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  useCount: { ...typography.caption, color: colors.muted, fontWeight: '700', flex: 1 },
  copy: { minWidth: 0, flex: 1, gap: spacing.xs },
  title: { ...typography.item, color: colors.ink, flex: 1 },
  heroTitle: { fontSize: 32, lineHeight: 35, letterSpacing: -1.5, fontWeight: '900', color: posterInk },
  bannerTitle: { ...typography.heading, color: posterInk },
  detail: { ...typography.caption, color: colors.muted },
  posterText: { color: posterInk },
  discoveryPosterDetail: { color: '#514450' },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));
