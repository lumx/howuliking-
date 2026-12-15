import Svg, { Path } from 'react-native-svg';
import paths from '../../../assets/icon-paths.json';

type Glyph = keyof typeof paths;
const glyphByName = {
  'chevron-back': 'back', 'chevron-forward': 'chev', 'home-outline': 'home', home: 'home', add: 'plus',
  'new-round': 'new-round', 'add-outline': 'plus', 'arrow-back': 'back', 'chevron-up': 'up', 'chevron-down': 'down', close: 'close',
  'close-outline': 'close', 'search-outline': 'search', 'ellipsis-horizontal': 'more',
  'mail-outline': 'mail', 'mail-open-outline': 'mail-open', 'person-add-outline': 'add-friend', 'checkmark-circle-outline': 'complete',
  'eye-outline': 'visible', 'eye-off-outline': 'hidden', 'image-outline': 'photo', 'images-outline': 'photos', 'camera-outline': 'camera',
  'crop-outline': 'crop', 'pencil-outline': 'edit', 'share-outline': 'share', 'trash-outline': 'delete', 'ban-outline': 'blocked',
  'bar-chart-outline': 'analytics', 'pulse-outline': 'diagnostics', 'list-outline': 'list', 'swap-vertical-outline': 'reorder', 'arrow-up-outline': 'move-up',
  'arrow-down-outline': 'move-down', 'square-outline': 'square', checkbox: 'checked', 'radio-button-on': 'radio-on',
  'radio-button-off': 'radio', 'heart-outline': 'couples', heart: 'couples',
  'person-outline': 'person', person: 'person', 'time-outline': 'time', 'documents-outline': 'sheets',
  'warning-outline': 'warning', 'information-outline': 'info',
  'people-outline': 'friends', 'group-outline': 'groups', 'notifications-outline': 'bell',
  'vibrate': 'haptics', 'options-outline': 'settings', 'lock-closed-outline': 'lock', checkmark: 'check', star: 'star', 'star-outline': 'star',
} as const satisfies Record<string, Glyph>;

export type GalleryIconName = keyof typeof glyphByName;

function GlyphIcon({ glyph, size, color, fill = 'none' }: { glyph: Glyph; size: number; color: string; fill?: string }) {
  return <Svg accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    pointerEvents="none" width={size} height={size} viewBox="0 0 24 24">
    <Path d={paths[glyph]} fill={fill} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function GalleryIcon({ name, size, color, fill }: { name: GalleryIconName; size: number; color: string; fill?: string }) {
  return <GlyphIcon glyph={glyphByName[name]} size={size} color={color}
    fill={fill ?? (name === 'star' || name === 'heart' ? color : 'none')} />;
}

const topics = new Map<string, Glyph>([
  ['karaoke', 'karaoke'], ['games', 'games'], ['gym', 'gym'], ['cooking', 'cooking'], ['food', 'food'], ['brunch', 'brunch'],
  ['friends', 'friends'], ['family', 'family'], ['couples', 'couples'], ['teammates', 'teammates'], ['daytime', 'daytime'],
  ['night', 'night'], ['outdoors', 'outdoors'], ['at-home', 'home'], ['celebration', 'celebration'],
  ['coffee', 'coffee'], ['drinks', 'drinks'], ['movies', 'movies'], ['music', 'music'], ['trivia', 'trivia'],
  ['sports', 'sports'], ['walking', 'walking'], ['coworkers', 'coworkers'], ['birthday', 'birthday'],
  ['date-night', 'date-night'], ['restaurant', 'restaurant'],
]);

export function TopicIcon({ id, color, size = 21 }: { id: string; color: string; size?: number }) {
  return <GlyphIcon glyph={topics.get(id) ?? 'tag'} size={size} color={color} />;
}
