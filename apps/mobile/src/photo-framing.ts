export type PhotoShape = 'original' | 'wide' | 'square' | 'portrait';
export type PhotoRotation = 0 | 90 | 180 | 270;
export type PhotoSize = { width: number; height: number };

export type PhotoFrame = {
  sourceRevision: string;
  shape: PhotoShape;
  rotation?: PhotoRotation;
  zoom: number;
  x: number;
  y: number;
  thumbX: number;
  thumbY: number;
  thumbZoom?: number;
};

export type PhotoRect = PhotoSize & { x: number; y: number };
export type FrameTarget = 'detail' | 'thumb';
export const HOME_POSTER_HEIGHT = 150;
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

const clockwiseTurns: Record<PhotoRotation, PhotoRotation> = { 0: 90, 90: 180, 180: 270, 270: 0 };

export function rotatePhotoFrame(frame: PhotoFrame): PhotoFrame {
  return {
    ...frame, rotation: clockwiseTurns[frame.rotation ?? 0],
    x: 1 - frame.y, y: frame.x, thumbX: 1 - frame.thumbY, thumbY: frame.thumbX,
  };
}

export function photoSizeAfterRotation(size: PhotoSize, rotation?: PhotoRotation): PhotoSize {
  return rotation === 90 || rotation === 270 ? { width: size.height, height: size.width } : size;
}

function isZoom(value: unknown): value is number {
  return typeof value === 'number' && value >= 1 && value <= MAX_FRAME_ZOOM;
}

export function isPhotoFrame(value: unknown): value is PhotoFrame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<PhotoFrame>;
  return typeof frame.sourceRevision === 'string' && frame.sourceRevision.length > 0
    && (frame.shape === 'original' || frame.shape === 'wide' || frame.shape === 'square' || frame.shape === 'portrait')
    && (frame.rotation === undefined || frame.rotation === 0 || frame.rotation === 90 || frame.rotation === 180 || frame.rotation === 270)
    && isZoom(frame.zoom) && (frame.thumbZoom === undefined || isZoom(frame.thumbZoom))
    && [frame.x, frame.y, frame.thumbX, frame.thumbY].every((position) => typeof position === 'number' && position >= 0 && position <= 1);
}

export function cropInside(parent: PhotoRect, aspect: number, zoom: number, x: number, y: number): PhotoRect {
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

export function homePosterCrop(detail: PhotoRect, posterWidth: number): PhotoRect {
  return cropInside(detail, posterWidth / HOME_POSTER_HEIGHT, 1, 0.5, 0.5);
}

/** Width, height and rectangles are measured in the rotated photo's coordinates. */
export function frameRectangles(width: number, height: number, frame: PhotoFrame) {
  const original = { x: 0, y: 0, width, height };
  const aspect = ratios[frame.shape] ?? width / height;
  const detail = cropInside(original, aspect, clamp(frame.zoom, 1, MAX_FRAME_ZOOM), frame.x, frame.y);
  const thumb = cropInside(detail, 1, clamp(frame.thumbZoom ?? 1, 1, MAX_FRAME_ZOOM), frame.thumbX, frame.thumbY);
  return { original, detail, thumb };
}

function roundBound(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, Math.round(value)));
}

/** Convert a preview rectangle into a safe integer crop for ImageManipulator. */
export function integerCrop(rect: PhotoRect, parent: PhotoRect): PhotoRect {
  const x = roundBound(rect.x, parent.x, parent.x + parent.width - 1);
  const y = roundBound(rect.y, parent.y, parent.y + parent.height - 1);
  const right = roundBound(rect.x + rect.width, x + 1, parent.x + parent.width);
  const bottom = roundBound(rect.y + rect.height, y + 1, parent.y + parent.height);
  return { x, y, width: right - x, height: bottom - y };
}

/** Integer export rectangles. The thumbnail is re-centered inside the integer detail crop. */
export function integerFrameRectangles(width: number, height: number, frame: PhotoFrame) {
  const original = { x: 0, y: 0, width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const floating = frameRectangles(original.width, original.height, frame);
  const detail = integerCrop(floating.detail, original);
  const detailLocal = { x: 0, y: 0, width: detail.width, height: detail.height };
  const thumbLocal = cropInside(detailLocal, 1, clamp(frame.thumbZoom ?? 1, 1, MAX_FRAME_ZOOM), frame.thumbX, frame.thumbY);
  const thumb = integerCrop({ ...thumbLocal, x: detail.x + thumbLocal.x, y: detail.y + thumbLocal.y }, detail);
  const square = Math.min(thumb.width, thumb.height);
  const squareThumb = {
    x: Math.min(detail.x + detail.width - square, Math.max(detail.x, thumb.x)),
    y: Math.min(detail.y + detail.height - square, Math.max(detail.y, thumb.y)),
    width: square,
    height: square,
  };
  return { original, detail, thumb: squareThumb };
}

export function zoomPhotoFrame(frame: PhotoFrame, target: FrameTarget, factor: number, width: number, height: number,
  anchor = { x: 0.5, y: 0.5 }): PhotoFrame {
  const zoom = target === 'thumb' ? frame.thumbZoom ?? 1 : frame.zoom;
  const nextZoom = clamp(zoom * factor, 1, MAX_FRAME_ZOOM);
  if (nextZoom === zoom) return frame;
  const before = frameRectangles(width, height, frame);
  const next = target === 'thumb' ? { ...frame, thumbZoom: nextZoom } : { ...frame, zoom: nextZoom };
  const after = frameRectangles(width, height, next)[target];
  const crop = before[target];
  const parent = target === 'thumb' ? before.detail : before.original;
  const slackX = parent.width - after.width;
  const slackY = parent.height - after.height;
  const x = slackX > 0.5 ? clamp((crop.x - parent.x + (crop.width - after.width) * anchor.x) / slackX) : undefined;
  const y = slackY > 0.5 ? clamp((crop.y - parent.y + (crop.height - after.height) * anchor.y) / slackY) : undefined;
  return target === 'thumb'
    ? { ...next, thumbX: x ?? frame.thumbX, thumbY: y ?? frame.thumbY }
    : { ...next, x: x ?? frame.x, y: y ?? frame.y };
}

export function panFrame(frame: PhotoFrame, target: FrameTarget, dx: number, dy: number,
  displayedWidth: number, displayedHeight: number, sourceWidth: number, sourceHeight: number): PhotoFrame {
  const { original, detail, thumb } = frameRectangles(sourceWidth, sourceHeight, frame);
  const parent = target === 'thumb' ? detail : original;
  const child = target === 'thumb' ? thumb : detail;
  const next = { ...frame };
  const move = (key: 'x' | 'y' | 'thumbX' | 'thumbY', delta: number, size: number, displayed: number, slack: number) => {
    if (slack > 0.5 && displayed > 0) next[key] = clamp(next[key] - delta * size / displayed / slack);
  };
  move(target === 'thumb' ? 'thumbX' : 'x', dx, child.width, displayedWidth, parent.width - child.width);
  move(target === 'thumb' ? 'thumbY' : 'y', dy, child.height, displayedHeight, parent.height - child.height);
  return next;
}
