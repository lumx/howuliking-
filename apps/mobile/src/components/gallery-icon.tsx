import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import Svg, { Path } from 'react-native-svg';
import paths from '../../assets/icon-paths.json';

type Glyph = keyof typeof paths;
type IconName = ComponentProps<typeof Ionicons>['name'];
const glyphByName: Partial<Record<IconName, Glyph>> = {
  'chevron-back': 'back', 'chevron-forward': 'chev', 'home-outline': 'home', home: 'home', add: 'plus',
  'add-outline': 'plus', 'arrow-back': 'back', 'chevron-up': 'up', 'chevron-down': 'down', close: 'close',
  'close-outline': 'close', 'search-outline': 'search', 'ellipsis-horizontal': 'more',
  'mail-outline': 'mail', 'mail-open-outline': 'mail-open', 'person-add-outline': 'add-friend', 'checkmark-circle-outline': 'complete',
  'eye-outline': 'visible', 'eye-off-outline': 'hidden', 'image-outline': 'photo', 'images-outline': 'photos', 'camera-outline': 'camera',
  'crop-outline': 'crop', 'pencil-outline': 'edit', 'share-outline': 'share', 'trash-outline': 'delete', 'ban-outline': 'blocked',
  'bar-chart-outline': 'analytics', 'pulse-outline': 'diagnostics', 'list-outline': 'list', 'arrow-up-outline': 'move-up',
  'arrow-down-outline': 'move-down', 'square-outline': 'square', checkbox: 'checked', 'radio-button-on': 'radio-on',
  'radio-button-off': 'radio', 'heart-outline': 'couples', heart: 'couples',
  'person-outline': 'person', person: 'person', 'time-outline': 'time', 'documents-outline': 'sheets',
  'people-outline': 'friends', 'folder-open-outline': 'groups', 'notifications-outline': 'bell',
  'options-outline': 'settings', 'lock-closed-outline': 'lock', checkmark: 'check', star: 'star', 'star-outline': 'star',
};

function GlyphIcon({ glyph, size, color, fill = 'none' }: { glyph: Glyph; size: number; color: string; fill?: string }) {
  return <Svg accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    pointerEvents="none" width={size} height={size} viewBox="0 0 24 24">
    <Path d={paths[glyph]} fill={fill} stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function GalleryIcon({ name, size, color, fill }: { name: IconName; size: number; color: string; fill?: string }) {
  const glyph = glyphByName[name];
  return glyph ? <GlyphIcon glyph={glyph} size={size} color={color} fill={fill ?? (name === 'star' || name === 'heart' ? color : 'none')} />
    : <Ionicons accessible={false} name={name} size={size} color={color} />;
}

const topics = new Map<string, Glyph>([
  ['karaoke', 'karaoke'], ['games', 'games'], ['gym', 'gym'], ['cooking', 'cooking'], ['food', 'food'], ['brunch', 'brunch'],
  ['friends', 'friends'], ['family', 'family'], ['couples', 'couples'], ['teammates', 'teammates'], ['daytime', 'daytime'],
  ['night', 'night'], ['outdoors', 'outdoors'], ['at-home', 'home'], ['celebration', 'celebration'],
]);

export function TopicIcon({ id, color }: { id: string; color: string }) {
  return <GlyphIcon glyph={topics.get(id) ?? 'tag'} size={21} color={color} />;
}
