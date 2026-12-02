import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { PosterHalftone, Sticker, type StickerKind } from '@/components/gallery-art';
import { GalleryIcon, TopicIcon } from '@/components/gallery-icon';
import { spacing, useColors } from '@/theme';

const karaokeId = '3ab566dd-2267-4b81-8cc6-324241ac64ab';
const demoKaraokeId = 't-1';
const featuredStarterIds = new Set([karaokeId, demoKaraokeId]);

const starterArt = new Map<string, StickerKind>([
  [karaokeId, 'tape'],
  ['6986dde7-62c6-4560-8431-67f2d9eaecf6', 'dice'],
  ['dbb933f2-8ba9-4a3b-9658-2ac04609c566', 'pizza'],
  [demoKaraokeId, 'tape'],
  ['t-2', 'pizza'],
]);
const posterInk = '#211E28';

type TemplateIdentity = { id: string; sourceId?: string; tagIds?: readonly string[] };

export function isFeaturedStarter(id: string) {
  return featuredStarterIds.has(id);
}

function stickerFor({ id, sourceId }: TemplateIdentity) {
  return starterArt.get(id) ?? (sourceId ? starterArt.get(sourceId) : undefined);
}

function TemplateGlyph({ tagId, size }: { tagId?: string; size: number }) {
  return tagId ? <TopicIcon id={tagId} size={size} color={posterInk} />
    : <GalleryIcon name="documents-outline" size={size} color={posterInk} />;
}

export function TemplatePickerButton({ disabled = false, onPress }: { disabled?: boolean; onPress: () => void }) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const showStickers = (width - spacing.md * 2) / fontScale >= 255;
  return <Pressable accessibilityRole="button" accessibilityLabel="Use a template" accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.picker, { backgroundColor: colors.paper, borderColor: colors.line },
      (pressed || disabled) && styles.pressed]}>
    <PosterHalftone />
    <Text style={[styles.pickerLabel, { color: colors.ink }]}>Use a template</Text>
    {showStickers && <View style={styles.pickerArt}>
      <Sticker kind="pizza" size={43} style={styles.pickerPizza} />
      <Sticker kind="dice" size={42} style={styles.pickerDice} />
    </View>}
    <GalleryIcon name="chevron-forward" size={17} color={colors.ink} />
  </Pressable>;
}

export function TemplateThumbnail({ template, size = 51, preferTopic = false }: {
  template: TemplateIdentity; size?: number; preferTopic?: boolean;
}) {
  const colors = useColors();
  const tagId = template.tagIds?.[0];
  const art = preferTopic && tagId ? undefined : stickerFor(template);
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.thumbnail, { width: size, height: size, borderRadius: Math.round(size * 0.2),
      backgroundColor: art === 'pizza' ? '#FFDBAF' : colors.lavender }]}>
    {art ? <Sticker kind={art} size={Math.round(size * 0.86)} style={styles.thumbnailSticker} />
      : <TemplateGlyph tagId={tagId} size={Math.round(size * 0.47)} />}
  </View>;
}

export function TemplateCover({ template, title, count, onPreview }: {
  template: TemplateIdentity; title: string; count: number; onPreview?: () => void;
}) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const available = width - 2 * spacing.md;
  const compact = available / fontScale < 275;
  const size = Math.min(139, available * (compact ? 0.3 : 0.39));
  const art = stickerFor(template);
  const backgroundColor = art === 'tape' ? colors.rose : art === 'pizza' ? '#FFC582' : art === 'dice' ? '#C9C8FF' : colors.lavender;
  const detail = `${count} ${count === 1 ? 'question' : 'questions'}`;
  const content = <>
    <PosterHalftone />
    {art ? <Sticker kind={art} size={size} style={[styles.coverArt, compact && styles.compactArt]} />
      : <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.coverGlyph}>
          <TemplateGlyph tagId={template.tagIds?.[0]} size={26} />
        </View>}
    <Text style={[styles.coverTitle, art && !compact && styles.illustratedTitle]}>{title}</Text>
    <View style={styles.coverMeta}>
      <Text style={styles.coverDetail}>{detail}{onPreview ? ' · Preview' : ''}</Text>
      {onPreview && <GalleryIcon name="chevron-forward" size={14} color={posterInk} />}
    </View>
  </>;
  const coverStyle = [styles.cover, compact && art && { paddingTop: size + spacing.sm }, { backgroundColor }];
  return onPreview
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${detail}, Preview`} onPress={onPreview}
        style={({ pressed }) => [...coverStyle, pressed && styles.pressed]}>{content}</Pressable>
    : <View style={coverStyle}>{content}</View>;
}

const styles = StyleSheet.create({
  picker: { minHeight: 62, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center',
    gap: 8, borderRadius: 11, borderWidth: 1, overflow: 'hidden' },
  pickerLabel: { flex: 1, fontSize: 18, fontWeight: '700' },
  pickerArt: { width: 67, height: 44 },
  pickerPizza: { position: 'absolute', left: 0, transform: [{ rotate: '-13deg' }] },
  pickerDice: { position: 'absolute', right: 0, bottom: -2, transform: [{ rotate: '9deg' }] },
  thumbnail: { alignItems: 'center', justifyContent: 'center' },
  thumbnailSticker: { transform: [{ rotate: '-5deg' }] },
  cover: {
    minHeight: 185, padding: 17, borderRadius: 13, borderColor: '#242332', borderWidth: 1, overflow: 'hidden',
    justifyContent: 'flex-end', alignItems: 'flex-start', gap: 8,
  },
  coverArt: { position: 'absolute', top: 16, right: '5%', transform: [{ rotate: '5deg' }] },
  compactArt: { right: '3%', top: spacing.sm },
  coverGlyph: { alignSelf: 'flex-end', width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: posterInk, backgroundColor: '#FFFFFF42' },
  coverTitle: { fontSize: 38, color: posterInk, letterSpacing: -2.4, fontWeight: '900' },
  illustratedTitle: { maxWidth: '58%' },
  coverDetail: { color: posterInk, fontSize: 13, fontWeight: '700' },
  coverMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  pressed: { opacity: 0.75 },
});
