import { Text, View } from 'react-native';
import type { ComponentProps, PropsWithChildren } from 'react';
import { PosterHalftone, Sticker } from '@/components/gallery-art';
import { GalleryIcon } from '@/components/gallery-icon';
import { TemplateThumbnail } from '@/components/template-art';
import { useContentWidth } from '@/components/ui';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';

export const templatePositions = [1, 2, 3] as const;
export type TemplatePosition = typeof templatePositions[number];

type HighlightProps = PropsWithChildren<{
  position: TemplatePosition;
  template: ComponentProps<typeof TemplateThumbnail>['template'];
  title: string;
  detail: string;
  useCount?: number;
  expanded?: boolean;
  discovery?: boolean;
  preferTopic?: boolean;
}>;

const medals = { 1: 'gold-medal', 2: 'silver-medal', 3: 'bronze-medal' } as const;
const artworkSizes = { 1: 84, 2: 52, 3: 32 } as const;
const posterInk = '#211E28';

export function TemplateHighlight({ position, template, title, detail, useCount, expanded, discovery = false, preferTopic, children }: HighlightProps) {
  const styles = useStyles();
  const colors = useColors();
  const { onLayout, textWidth } = useContentWidth();
  const compact = textWidth < 255;
  const inlineChevron = compact && !discovery;
  const banner = position !== 3;
  const rowStyle = position === 1 ? styles.first : position === 2 ? styles.second : styles.third;
  const discoveryStyle = position === 1 ? styles.discoveryFirst : position === 2 ? styles.discoverySecond : styles.discoveryThird;
  const discoveryHero = discovery && position === 1;
  const chevron = <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'}
    size={16} color={banner ? posterInk : colors.muted} />;

  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={onLayout} style={[styles.row, rowStyle, discovery && discoveryStyle]}>
    {banner && <PosterHalftone />}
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
    {!inlineChevron && <View style={styles.trailing}>
      {!compact && <View style={[banner && styles.sticker, discoveryHero && styles.discoveryHeroSticker]}>
        <TemplateThumbnail template={template} size={discoveryHero ? 80 : artworkSizes[position]} preferTopic={preferTopic} />
      </View>}
      {chevron}
    </View>}
  </View>;
}

const useStyles = themedStyles(colors => ({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, overflow: 'hidden' },
  first: { minHeight: 150, padding: spacing.md, borderRadius: radius.surface, borderWidth: 1,
    borderColor: posterInk, backgroundColor: colors.rose },
  second: { minHeight: 98, padding: 12, borderRadius: radius.control, borderWidth: 1,
    borderColor: posterInk, backgroundColor: colors.lavender },
  third: { minHeight: 64, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm,
    borderStartWidth: 3, borderStartColor: '#B87649' },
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
  sticker: { borderWidth: 2, borderRadius: 12, borderColor: '#FFFCF0', backgroundColor: '#FFFCF0',
    transform: [{ rotate: '-6deg' }] },
  discoveryHeroSticker: { borderRadius: 18 },
}));
