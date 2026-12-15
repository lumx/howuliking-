export const photoStickers = {
  star: 'Star',
  pizza: 'Pizza',
  dice: 'Dice',
  tape: 'Cassette',
} as const;

export const photoEmojis = {
  '😀': 'Grinning face',
  '😂': 'Laughing face',
  '😍': 'Heart eyes',
  '😎': 'Sunglasses',
  '❤️': 'Red heart',
  '🔥': 'Fire',
  '✨': 'Sparkles',
  '⭐': 'Star',
  '🎉': 'Party popper',
  '🙌': 'Raised hands',
  '👍': 'Thumbs up',
  '💯': 'Hundred points',
  '🍕': 'Pizza',
  '🍿': 'Popcorn',
  '🎤': 'Microphone',
  '🎮': 'Video game',
} as const;

export const photoTextColors = { cream: '#fffaf0', gold: '#ffdf28', rose: '#ffc1d3', blue: '#82d7ff', black: '#201821' } as const;
export const photoTextLooks = { label: 'Label', shadow: 'Shadow', italic: 'Italic', serif: 'Serif' } as const;

export const maxPhotoOverlays = 8;
export const maxOverlayText = 80;

type Placement = { id: string; x: number; y: number; scale: number; rotation: number };
export type PhotoTextAppearance = { color?: keyof typeof photoTextColors; look?: keyof typeof photoTextLooks };
export type PhotoOverlayContent =
  | ({ kind: 'text'; text: string } & PhotoTextAppearance)
  | { kind: 'emoji'; emoji: keyof typeof photoEmojis }
  | { kind: 'sticker'; sticker: keyof typeof photoStickers };
export type PhotoOverlay = Placement & PhotoOverlayContent;

export function isPhotoOverlay(value: unknown): value is PhotoOverlay {
  if (!value || typeof value !== 'object') return false;
  const layer = value as PhotoOverlay;
  return typeof layer.id === 'string' && layer.id.length > 0
    && Number.isFinite(layer.x) && layer.x >= 0 && layer.x <= 1
    && Number.isFinite(layer.y) && layer.y >= 0 && layer.y <= 1
    && Number.isFinite(layer.scale) && layer.scale >= 0.4 && layer.scale <= 2.5
    && Number.isFinite(layer.rotation) && Math.abs(layer.rotation) <= 180
    && isOverlayContent(layer);
}

function isOverlayContent(layer: PhotoOverlayContent) {
  switch (layer.kind) {
    case 'text':
      return typeof layer.text === 'string' && Boolean(layer.text.trim()) && layer.text.length <= maxOverlayText
        && (layer.color === undefined || (typeof layer.color === 'string' && Object.hasOwn(photoTextColors, layer.color)))
        && (layer.look === undefined || (typeof layer.look === 'string' && Object.hasOwn(photoTextLooks, layer.look)));
    case 'emoji':
      return typeof layer.emoji === 'string' && Object.hasOwn(photoEmojis, layer.emoji);
    case 'sticker':
      return typeof layer.sticker === 'string' && Object.hasOwn(photoStickers, layer.sticker);
    default:
      return false;
  }
}

export function adjustPhotoOverlay(layer: PhotoOverlay, dx: number, dy: number, scale: number, degrees: number): PhotoOverlay {
  return {
    ...layer,
    x: Math.max(0, Math.min(1, layer.x + dx)),
    y: Math.max(0, Math.min(1, layer.y + dy)),
    scale: Math.max(0.4, Math.min(2.5, layer.scale * scale)),
    rotation: ((layer.rotation + degrees + 540) % 360) - 180,
  };
}

export function layerLabel(layer: PhotoOverlay) {
  return layer.kind === 'text' ? layer.text : layer.kind === 'emoji' ? photoEmojis[layer.emoji] : photoStickers[layer.sticker];
}
