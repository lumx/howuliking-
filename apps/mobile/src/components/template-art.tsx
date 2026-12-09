import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { PosterHalftone, Sticker, type StickerKind } from '@/components/gallery-art';
import { GalleryIcon, TopicIcon } from '@/components/gallery-icon';
import { radius, spacing, typography, useColors } from '@/theme';

const karaokeId = '3ab566dd-2267-4b81-8cc6-324241ac64ab';
const demoKaraokeId = 't-1';
const featuredStarterIds = new Set([karaokeId, demoKaraokeId]);

const starterArt = new Map<string, StickerKind>([
  [karaokeId, 'tape'],
  ['6986dde7-62c6-4560-8431-67f2d9eaecf6', 'dice'],
  ['dbb933f2-8ba9-4a3b-9658-2ac04609c566', 'pizza'],
  ['b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 'brunch-sticker'],
  [demoKaraokeId, 'tape'],
  ['t-2', 'pizza'],
]);
const topicArt = new Map<string, StickerKind>([
  ['karaoke', 'tape'],
  ['music', 'tape'],
  ['games', 'dice'],
  ['cooking', 'pizza'],
  ['food', 'pizza'],
  ['brunch', 'brunch-sticker'],
  ['outdoors', 'outdoors-sticker'],
]);
const posterInk = '#211E28';
const stickerPaper = '#FFFCF0';

type TemplateIdentity = { id: string; sourceId?: string; tagIds?: readonly string[] };

export function isFeaturedStarter(id: string) {
  return featuredStarterIds.has(id);
}

function artworkFor({ id, sourceId, tagIds }: TemplateIdentity): { kind: StickerKind; topic?: string } {
  const topic = tagIds?.[0];
  const starter = starterArt.get(id);
  if (starter) return { kind: starter };
  if (topic) return { kind: topicArt.get(topic) ?? 'topic-sticker', topic };
  const source = sourceId ? starterArt.get(sourceId) : undefined;
  return { kind: source ?? 'question-cards' };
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

export function TemplateThumbnail({ template, size = 32 }: {
  template: TemplateIdentity; size?: number;
}) {
  const { kind, topic } = artworkFor(template);
  const backing = kind === 'pizza' || kind === 'brunch-sticker' ? '#FFDBAF'
    : kind === 'outdoors-sticker' ? '#ADF0D4' : kind === 'question-cards' ? '#BCE0FF' : '#C9B4F1';
  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.thumbnail, { width: size, height: size, borderRadius: Math.round(size * 0.2),
      borderWidth: size >= 72 ? 3 : 2, backgroundColor: backing }]}>
    <Sticker kind={kind} size={Math.round(size * 0.87)} />
    {kind === 'topic-sticker' && topic && <View style={styles.topicGlyph}>
      <TopicIcon id={topic} size={Math.round(size * 0.36)} color={posterInk} />
    </View>}
  </View>;
}

export function TemplateCover({ template, title, count, onPreview }: {
  template: TemplateIdentity; title: string; count: number; onPreview?: () => void;
}) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const available = width - 2 * spacing.md;
  const compact = available / fontScale < 275;
  const size = Math.round(Math.min(88, available * (compact ? 0.26 : 0.34)));
  const { kind } = artworkFor(template);
  const backgroundColor = kind === 'tape' ? colors.rose
    : kind === 'pizza' || kind === 'brunch-sticker' ? '#FFC582'
    : kind === 'outdoors-sticker' ? colors.mint : kind === 'dice' ? '#C9C8FF' : colors.lavender;
  const detail = `${count} ${count === 1 ? 'question' : 'questions'}`;
  const content = <>
    <PosterHalftone />
    <View style={[styles.coverContent, compact && styles.compactCover]}>
      <View style={[styles.coverCopy, !compact && styles.wideCopy]}>
        <Text style={styles.coverTitle}>{title}</Text>
        <View style={styles.coverMeta}>
          <Text style={styles.coverDetail}>{detail}{onPreview ? ' · Preview' : ''}</Text>
          {onPreview && <GalleryIcon name="chevron-forward" size={14} color={posterInk} />}
        </View>
      </View>
      <View style={compact && styles.compactArt}>
        <TemplateThumbnail template={template} size={size} />
      </View>
    </View>
  </>;
  const coverStyle = [styles.cover, { backgroundColor }];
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
  thumbnail: { alignItems: 'center', justifyContent: 'center', borderColor: stickerPaper, transform: [{ rotate: '-6deg' }] },
  topicGlyph: { position: 'absolute' },
  cover: {
    minHeight: 144, padding: spacing.md, borderRadius: radius.surface, borderColor: '#242332', borderWidth: 1, overflow: 'hidden',
    justifyContent: 'center',
  },
  coverContent: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  compactCover: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  coverCopy: { minWidth: 0, gap: spacing.xs },
  wideCopy: { flex: 1 },
  compactArt: { alignSelf: 'flex-end' },
  coverTitle: { ...typography.heading, color: posterInk, fontWeight: '800' },
  coverDetail: { ...typography.caption, color: posterInk, flexShrink: 1 },
  coverMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  pressed: { opacity: 0.75 },
});
