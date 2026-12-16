import { GalleryIcon, type GalleryIconName } from './gallery-icon';
import { useState, type ReactElement } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import illustrations from '../../../assets/illustrations.json';
import { bannerFills, bannerInk, radius, themedStyles, useColors } from '../tokens';

export type StickerKind = Exclude<keyof typeof illustrations, 'poster-halftone'>;

function Illustration({ kind }: { kind: StickerKind }) {
  return <SvgXml xml={illustrations[kind]} width="100%" height="100%" accessible={false}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" />;
}

export function Sticker({ kind, size, style }: { kind: StickerKind; size: number; style?: StyleProp<ViewStyle> }) {
  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[{ width: size, height: size }, style]}>
    <Illustration kind={kind} />
  </View>;
}

// Android recreates the patterned SVG bitmap whenever the Profile tab reattaches.
export function ProfileStar({ size, style }: { size: number; style: StyleProp<ImageStyle> }) {
  if (Platform.OS !== 'android') return <Sticker kind="star" size={size} style={style} />;
  return <Image source={require('../../../assets/profile-star.png')} fadeDuration={0} pointerEvents="none"
    accessible={false} importantForAccessibility="no-hide-descendants" style={[style, { width: size, height: size }]} />;
}

export function PosterHalftone() {
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.halftone}>
    <Image source={require('../../../assets/poster-halftone.png')} style={styles.halftoneImage}
      resizeMode="stretch" fadeDuration={0} />
  </View>;
}

export function IconSticker({ name, small = false }: { name: GalleryIconName; small?: boolean }) {
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.iconSticker, small && styles.smallIconSticker]}>
    <GalleryIcon name={name} size={small ? 24 : 38} color="#211E28" />
  </View>;
}

type BannerTone = keyof typeof bannerFills;
const sectionArtwork = {
  friends: { tone: 'rose', sticker: 'friend-sticker' },
  groups: { tone: 'lavender', sticker: 'group-sticker' },
  alerts: { tone: 'mint', sticker: 'bell-sticker' },
  activity: { tone: 'lavender', icon: 'time-outline' },
  templates: { tone: 'sky', icon: 'documents-outline' },
  settings: { tone: 'lavender', icon: 'options-outline' },
  profile: { tone: 'profile', icon: 'person-outline' },
  email: { tone: 'lavender', icon: 'mail-outline' },
  blocked: { tone: 'lavender', icon: 'ban-outline' },
  haptics: { tone: 'lavender', icon: 'vibrate' },
  diagnostics: { tone: 'lavender', icon: 'pulse-outline' },
  analytics: { tone: 'lavender', icon: 'bar-chart-outline' },
  moderation: { tone: 'lavender', icon: 'information-outline' },
  download: { tone: 'lavender', icon: 'documents-outline' },
  deletion: { tone: 'lavender', icon: 'trash-outline' },
  newRound: { tone: 'newRound', sticker: 'new-round-sticker' },
  audience: { tone: 'newRound', sticker: 'group-sticker' },
  round: { tone: 'newRound', sticker: 'dice' },
  results: { tone: 'newRound', sticker: 'star' },
  ballots: { tone: 'newRound', icon: 'list-outline' },
} as const satisfies Record<string, { tone: BannerTone } & ({ sticker: StickerKind } | { icon: GalleryIconName })>;

export type BannerSection = keyof typeof sectionArtwork;

export function sectionFill(section: BannerSection, main = false) {
  return bannerFills[sectionArtwork[section].tone][main ? 'main' : 'detail'];
}

export function SectionBanner({ title, section, main = false }: { title: string; section: BannerSection; main?: boolean }) {
  const artwork = sectionArtwork[section];
  return <Bulletin compact inset title={title} fill={sectionFill(section, main)}
    art={'sticker' in artwork ? artwork.sticker : <IconSticker name={artwork.icon} small />} />;
}

export function Bulletin({ title, art, tone = 'lavender', fill, inset = false, compact = false }: {
  title: string; art: StickerKind | ReactElement; tone?: 'lavender' | 'rose' | 'yellow' | 'mint' | 'sky'; fill?: string; inset?: boolean; compact?: boolean;
}) {
  const colors = useColors();
  const backgroundColor = fill ?? (tone === 'yellow' ? colors.goldSurface : colors[tone]);
  const { width, fontScale } = useWindowDimensions();
  const showArt = !compact || (width - 32) / fontScale >= 220;
  return <View style={[styles.bulletin, compact && styles.compactBulletin, !inset && styles.bulletinMargin, { backgroundColor }]}>
    <PosterHalftone />
    <Text accessibilityRole="header" style={[styles.bulletinTitle, compact && styles.compactTitle]}>{title}</Text>
    {showArt && (typeof art === 'string' ? <Sticker kind={art} size={compact ? 50 : 62} style={styles.bulletinArt} /> : art)}
  </View>;
}

export function GalleryBack({ onPress, label = 'Back', disabled = false }: { onPress: () => void; label?: string; disabled?: boolean }) {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ disabled }} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.back, { backgroundColor: focused ? colors.action : 'transparent' }, (pressed || disabled) && styles.pressed]}>
    <GalleryIcon name="chevron-back" size={22} color={focused ? colors.onAction : colors.action} />
  </Pressable>;
}

export function IdentityPoster() {
  const styles = usePosterStyles();
  const { width, fontScale } = useWindowDimensions();
  const showArt = (width - 32) / fontScale >= 300;
  return <View style={[styles.poster, showArt && styles.withArt]}>
    <Wordmark onPoster />
    <Text style={styles.about}>Rate things and experiences with friends.</Text>
    {showArt && <Sticker kind="star" size={84} style={styles.posterArt} />}
  </View>;
}

export function Wordmark({ onPoster = false }: { onPoster?: boolean }) {
  const styles = useWordmarkStyles();
  return <View accessible accessibilityRole="header" accessibilityLabel="how u liking?" style={styles.row}>
    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.35}
      style={[styles.word, onPoster && styles.posterWord]}>how u liking</Text>
    <View style={[styles.tile, onPoster && styles.posterTile]}>
      <Text maxFontSizeMultiplier={1.35} style={[styles.word, styles.mark, onPoster && styles.posterMark]}>?</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  halftone: { position: 'absolute', width: '52%', height: '140%', right: '-5%', top: '-12%', transform: [{ rotate: '12deg' }] },
  halftoneImage: { width: '100%', height: '100%' },
  iconSticker: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFC1D3',
    borderRadius: 14, borderWidth: 3, borderColor: '#FFFCF0', transform: [{ rotate: '7deg' }] },
  smallIconSticker: { width: 42, height: 42, borderRadius: 10 },
  bulletin: { minHeight: 85, paddingVertical: 12, paddingHorizontal: 15, alignItems: 'center', gap: 8, flexDirection: 'row',
    borderRadius: 11, overflow: 'hidden', borderWidth: 1, borderColor: '#292234' },
  compactBulletin: { minHeight: 68, paddingVertical: 8, paddingHorizontal: 13 },
  compactTitle: { fontSize: 28, lineHeight: 32, letterSpacing: -1 },
  bulletinMargin: { marginBottom: 18 },
  bulletinTitle: { flex: 1, fontSize: 34, lineHeight: 39, fontWeight: '800', letterSpacing: -2, color: bannerInk },
  bulletinArt: { transform: [{ rotate: '-12deg' }] },
  back: { minHeight: 48, width: 48, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start', borderRadius: radius.control },
  pressed: { opacity: 0.65 },
});
const usePosterStyles = themedStyles(colors => ({
  poster: { minHeight: 139, justifyContent: 'center', backgroundColor: colors.goldSurface, borderWidth: 1, borderColor: '#242029',
    borderRadius: 12, overflow: 'hidden', padding: 16, marginBottom: 16 },
  withArt: { paddingRight: 95 },
  about: { fontSize: 15, lineHeight: 20, marginTop: 8, color: colors.onGold },
  posterArt: { position: 'absolute', right: 8, bottom: -1, transform: [{ rotate: '-11deg' }] },
}));

const useWordmarkStyles = themedStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 2 },
  word: { color: colors.ink, fontSize: 25, lineHeight: 31, fontWeight: '800', letterSpacing: -1.3, flexShrink: 1 },
  tile: { borderRadius: 4, paddingHorizontal: 4, backgroundColor: colors.goldSurface },
  mark: { color: colors.onGold },
  posterWord: { color: colors.onGold },
  posterTile: { backgroundColor: colors.onGold },
  posterMark: { color: colors.goldSurface },
}));
