export const photoStickers = {
  star: 'Star',
  pizza: 'Pizza',
  dice: 'Dice',
  tape: 'Cassette',
} as const;

export const maxPhotoOverlays = 8;
export const maxOverlayText = 80;

type Placement = { id: string; x: number; y: number; scale: number; rotation: number };
export type PhotoOverlay = Placement & (
  { kind: 'text'; text: string } | { kind: 'sticker'; sticker: keyof typeof photoStickers }
);

export function isPhotoOverlay(value: unknown): value is PhotoOverlay {
  if (!value || typeof value !== 'object') return false;
  const layer = value as PhotoOverlay;
  return typeof layer.id === 'string' && layer.id.length > 0
    && Number.isFinite(layer.x) && layer.x >= 0 && layer.x <= 1
    && Number.isFinite(layer.y) && layer.y >= 0 && layer.y <= 1
    && Number.isFinite(layer.scale) && layer.scale >= 0.4 && layer.scale <= 2.5
    && Number.isFinite(layer.rotation) && Math.abs(layer.rotation) <= 180
    && (layer.kind === 'text' ? typeof layer.text === 'string' && Boolean(layer.text.trim()) && layer.text.length <= maxOverlayText
      : layer.kind === 'sticker' && Object.hasOwn(photoStickers, layer.sticker));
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
