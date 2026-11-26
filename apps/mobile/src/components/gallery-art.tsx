import { GalleryIcon } from '@/components/gallery-icon';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import illustrations from '../../assets/illustrations.json';
import { radius, themedStyles, useColors } from '@/theme';

export type StickerKind = Exclude<keyof typeof illustrations, 'poster-halftone'>;

export function Illustration({ kind }: { kind: keyof typeof illustrations }) {
  return <SvgXml xml={illustrations[kind]} width="100%" height="100%" accessible={false}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" />;
}

export function Sticker({ kind, size, style }: { kind: StickerKind; size: number; style?: StyleProp<ViewStyle> }) {
  return <View pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[{ width: size, height: size }, style]}>
    <Illustration kind={kind} />
  </View>;
}

export function Bulletin({ title, art, tone = 'lavender' }: {
  title: string; art: StickerKind; tone?: 'rose' | 'lavender' | 'yellow';
}) {
  const colors = useColors();
  const fill = tone === 'rose' ? colors.rose : tone === 'yellow' ? colors.goldSurface : colors.lavender;
  return <View style={[styles.bulletin, { backgroundColor: fill }]}>
    <Text accessibilityRole="header" style={styles.bulletinTitle}>{title}</Text>
    <Sticker kind={art} size={62} style={styles.bulletinArt} />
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
  return <View style={styles.poster}>
    <Text accessibilityLabel="how u liking?" style={styles.word}>how u liking<Text style={styles.mark}>?</Text></Text>
    <Text style={styles.about}>Rate things and experiences with friends.</Text>
    <Sticker kind="star" size={84} style={styles.posterArt} />
  </View>;
}

const styles = StyleSheet.create({
  bulletin: { minHeight: 77, paddingVertical: 16, paddingLeft: 13, paddingRight: 80, justifyContent: 'center',
    borderRadius: 11, overflow: 'hidden', borderWidth: 1, borderColor: '#292234', marginBottom: 18 },
  bulletinTitle: { fontSize: 34, lineHeight: 39, fontWeight: '800', letterSpacing: -2, color: '#211b2b' },
  bulletinArt: { position: 'absolute', right: 9, bottom: -3, transform: [{ rotate: '-12deg' }] },
  back: { minHeight: 48, width: 48, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start', borderRadius: radius.control },
  pressed: { opacity: 0.65 },
});
const usePosterStyles = themedStyles(colors => ({
  poster: { minHeight: 139, justifyContent: 'center', backgroundColor: colors.goldSurface, borderWidth: 1, borderColor: '#242029',
    borderRadius: 12, overflow: 'hidden', padding: 16, paddingRight: 95, marginBottom: 16 },
  word: { color: colors.onGold, fontSize: 30, fontWeight: '900', letterSpacing: -1.9 },
  mark: { backgroundColor: '#212027', color: colors.goldSurface },
  about: { fontSize: 15, lineHeight: 20, marginTop: 8, color: colors.onGold },
  posterArt: { position: 'absolute', right: 8, bottom: -1, transform: [{ rotate: '-11deg' }] },
}));
