import type { PhotoStroke } from './photo-ink';

type PhotoShape = 'original' | 'wide' | 'square' | 'portrait';
type PhotoRotation = 0 | 90 | 180 | 270;
export type PhotoSize = { width: number; height: number };

export type PhotoFrame = {
  sourceRevision: string;
  shape: PhotoShape;
  rotation?: PhotoRotation;
  /** Additional clockwise rotation on the fixed canvas of a saved quarter-turn frame. */
  tilt?: number;
  /** Detail center offset from the source center, in units of the detail frame. */
  offset?: { x: number; y: number };
  zoom: number;
  x: number;
  y: number;
  thumbX: number;
  thumbY: number;
  thumbZoom?: number;
  ink?: PhotoStroke[];
};

export type PhotoRect = PhotoSize & { x: number; y: number };
type FrameTarget = 'detail' | 'thumb';
export const HOME_POSTER_HEIGHT = 150;
export const MIN_FRAME_ZOOM = 0.1;
export const MAX_FRAME_ZOOM = 3;

const ratios: Record<PhotoShape, number | undefined> = {
  original: undefined,
  wide: 1.8,
  square: 1,
  portrait: 0.8,
};

export function clamp(value: number, low = 0, high = 1) {
  return Math.min(high, Math.max(low, value));
}

export function centeredPhotoFrame(sourceRevision: string, shape: PhotoShape = 'original'): PhotoFrame {
  return { sourceRevision, shape, zoom: 1, x: 0.5, y: 0.5, thumbX: 0.5, thumbY: 0.5 };
}

export function photoSizeAfterRotation(size: PhotoSize, rotation?: PhotoRotation): PhotoSize {
  return rotation === 90 || rotation === 270 ? { width: size.height, height: size.width } : size;
}

function isZoom(value: unknown, minimum = 1): value is number {
  return typeof value === 'number' && value >= minimum && value <= MAX_FRAME_ZOOM;
}

export function isPhotoFrame(value: unknown): value is PhotoFrame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<PhotoFrame>;
  return typeof frame.sourceRevision === 'string' && frame.sourceRevision.length > 0
    && (frame.shape === 'original' || frame.shape === 'wide' || frame.shape === 'square' || frame.shape === 'portrait')
    && (frame.rotation === undefined || frame.rotation === 0 || frame.rotation === 90 || frame.rotation === 180 || frame.rotation === 270)
    && (frame.tilt === undefined || (Number.isFinite(frame.tilt) && Math.abs(frame.tilt) <= 180))
    && (frame.offset === undefined || (frame.offset !== null && Number.isFinite(frame.offset.x) && Number.isFinite(frame.offset.y)))
    && isZoom(frame.zoom, MIN_FRAME_ZOOM) && (frame.thumbZoom === undefined || isZoom(frame.thumbZoom))
    && [frame.x, frame.y, frame.thumbX, frame.thumbY].every((position) => typeof position === 'number' && position >= 0 && position <= 1);
}

function cropInside(parent: PhotoRect, aspect: number, zoom: number, x: number, y: number): PhotoRect {
  const width = Math.min(parent.width, parent.height * aspect) / zoom;
  const height = width / aspect;
  const horizontalSlack = parent.width - width;
  const verticalSlack = parent.height - height;
  return {
    x: parent.x + horizontalSlack * clamp(x),
    y: parent.y + verticalSlack * clamp(y),
    width,
    height,
  };
}

export function homePosterHeight(height: number, fontScale: number) {
  return Math.max(72, Math.min(HOME_POSTER_HEIGHT, Math.round(height / Math.max(1, fontScale) * 0.22)));
}

export function homePosterCrop(detail: PhotoRect, posterWidth: number, posterHeight = HOME_POSTER_HEIGHT): PhotoRect {
  return cropInside(detail, posterWidth / posterHeight, 1, 0.5, 0.5);
}

/** Width, height and rectangles are measured in the rotated photo's coordinates. */
export function frameRectangles(width: number, height: number, frame: PhotoFrame) {
  const original = { x: 0, y: 0, width, height };
  // Keep even panoramic legacy originals representable within the server's 80..1440 px range.
  const aspect = ratios[frame.shape] ?? clamp(width / height, 1 / 18, 18);
  const detail = cropInside(original, aspect, clamp(frame.zoom, MIN_FRAME_ZOOM, MAX_FRAME_ZOOM), frame.x, frame.y);
  if (frame.offset) {
    detail.x = (width - detail.width) / 2 + frame.offset.x * detail.width;
    detail.y = (height - detail.height) / 2 + frame.offset.y * detail.height;
  }
  const thumb = cropInside(detail, 1, clamp(frame.thumbZoom ?? 1, 1, MAX_FRAME_ZOOM), frame.thumbX, frame.thumbY);
  return { original, detail, thumb };
}

/** Rotate around the source point at the crop center, keeping the thumbnail within the same opening. */
export function rotatePhotoFrame(frame: PhotoFrame, source: PhotoSize): PhotoFrame {
  const size = photoSizeAfterRotation(source, frame.rotation);
  const before = frameRectangles(size.width, size.height, frame).detail;
  const rotation = ([90, 180, 270, 0] as const)[(frame.rotation ?? 0) / 90];
  const next = { ...frame, rotation };
  const after = frameRectangles(size.height, size.width, next).detail;
  // Offsets are measured in crop units, which change when the source turns.
  const x = (size.height / 2 - before.y - before.height / 2) / after.width;
  const y = (before.x + before.width / 2 - size.width / 2) / after.height;
  return { ...next, offset: { x, y } };
}

type Point = { x: number; y: number };
const center = { x: 0.5, y: 0.5 };

function moveDetail(frame: PhotoFrame, size: PhotoSize, detail: PhotoRect, dx: number, dy: number): PhotoFrame {
  const x = detail.x + detail.width / 2 - size.width / 2 + dx;
  const y = detail.y + detail.height / 2 - size.height / 2 + dy;
  // Keep the photo center reachable, including when a small photo is placed near a corner.
  const boundX = Math.max(size.width, detail.width) / 2;
  const boundY = Math.max(size.height, detail.height) / 2;
  return { ...frame, offset: { x: clamp(x, -boundX, boundX) / detail.width, y: clamp(y, -boundY, boundY) / detail.height } };
}

/** Finger positions are normalized to the opening. The same source point follows the moving midpoint. */
export function transformPhotoFrame(frame: PhotoFrame, target: FrameTarget, size: PhotoSize,
  factor: number, degrees: number, from: Point = center, to: Point = from): PhotoFrame {
  const before = frameRectangles(size.width, size.height, frame)[target];
  const tilt = ((frame.tilt ?? 0) + degrees + 540) % 360 - 180;
  const next = target === 'detail'
    ? { ...frame, tilt, zoom: clamp(frame.zoom * factor, MIN_FRAME_ZOOM, MAX_FRAME_ZOOM) }
    : { ...frame, tilt, thumbZoom: clamp((frame.thumbZoom ?? 1) * factor, 1, MAX_FRAME_ZOOM) };
  const rects = frameRectangles(size.width, size.height, next);
  const after = rects[target];
  const x = before.x + from.x * before.width - size.width / 2;
  const y = before.y + from.y * before.height - size.height / 2;
  const radians = degrees * Math.PI / 180;
  const dx = size.width / 2 + x * Math.cos(radians) - y * Math.sin(radians) - after.x - to.x * after.width;
  const dy = size.height / 2 + x * Math.sin(radians) + y * Math.cos(radians) - after.y - to.y * after.height;
  if (target === 'detail') return moveDetail(next, size, after, dx, dy);

  // The thumbnail is selected inside the finished round. Rotation affects the source in both views.
  const slackX = rects.detail.width - after.width;
  const slackY = rects.detail.height - after.height;
  next.thumbX = slackX > 0 ? clamp(next.thumbX + dx / slackX) : next.thumbX;
  next.thumbY = slackY > 0 ? clamp(next.thumbY + dy / slackY) : next.thumbY;
  if (!degrees) return next;
  const thumb = frameRectangles(size.width, size.height, next).thumb;
  return moveDetail(next, size, rects.detail, dx + after.x - thumb.x, dy + after.y - thumb.y);
}

/** Shared placement for the preview and both native JPEG renderers. */
export function photoPlacement(source: PhotoSize, frame: Pick<PhotoFrame, 'rotation' | 'tilt'>, crop: PhotoRect, output: PhotoSize) {
  const oriented = photoSizeAfterRotation(source, frame.rotation);
  const scale = output.width / crop.width;
  return {
    ...output, centerX: (oriented.width / 2 - crop.x) * scale, centerY: (oriented.height / 2 - crop.y) * scale,
    drawWidth: source.width * scale, drawHeight: source.height * scale, degrees: (frame.rotation ?? 0) + (frame.tilt ?? 0),
  };
}

export function exportSize(crop: PhotoRect, maxEdge: number) {
  const scale = Math.min(maxEdge / Math.max(crop.width, crop.height), Math.max(1, 80 / Math.min(crop.width, crop.height)));
  return { width: Math.round(crop.width * scale), height: Math.round(crop.height * scale) };
}
