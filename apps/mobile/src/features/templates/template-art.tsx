import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { PosterHalftone } from '@/design-system/art';
import { GalleryIcon } from '@/design-system/ui';
import { radius, spacing, templateColors, typography, useColors } from '@/design-system/tokens';
import { AuthenticatedImage } from '@/media';
import { useSession } from '@/state';

const { posterInk } = templateColors;
type TemplateIdentity = { coverId?: string; localCover?: string; listed?: boolean; shareId?: string | null };

export function TemplateThumbnail({ template, size = 32 }: { template: TemplateIdentity; size?: number }) {
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.2) };
  if (template.localCover) return <Image source={{ uri: template.localCover }} style={style} />;
  if (!template.coverId) return null;
  return <OnlineCover assetId={template.coverId} style={style}
    templateShare={template.listed ? undefined : template.shareId ?? undefined} />;
}

function OnlineCover(props: React.ComponentProps<typeof AuthenticatedImage>) {
  const { sessionId } = useSession();
  return <AuthenticatedImage {...props} sessionId={sessionId} />;
}

export function TemplateCover({ template, title, count, onPreview }: {
  template: TemplateIdentity; title: string; count: number; onPreview?: () => void;
}) {
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const available = width - 2 * spacing.md;
  const compact = available / fontScale < 275;
  const size = Math.round(Math.min(88, available * (compact ? 0.26 : 0.34)));
  const backgroundColor = colors.lavender;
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
      {(template.coverId || template.localCover) && <View style={compact && styles.compactArt}>
        <TemplateThumbnail template={template} size={size} />
      </View>}
    </View>
  </>;
  const coverStyle = [styles.cover, { backgroundColor }];
  return onPreview
    ? <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${detail}, Preview`} onPress={onPreview}
        style={({ pressed }) => [...coverStyle, pressed && styles.pressed]}>{content}</Pressable>
    : <View style={coverStyle}>{content}</View>;
}

const styles = StyleSheet.create({
  cover: {
    minHeight: 144, padding: spacing.md, borderRadius: radius.surface, borderColor: templateColors.line, borderWidth: 1, overflow: 'hidden',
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
