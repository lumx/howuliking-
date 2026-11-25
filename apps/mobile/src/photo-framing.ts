export type PhotoShape = 'original' | 'wide' | 'square' | 'portrait';

export type PhotoFrame = {
  sourceRevision: string;
  shape: PhotoShape;
  zoom: number;
  x: number;
  y: number;
  thumbX: number;
  thumbY: number;
};

export type PhotoRect = { x: number; y: number; width: number; height: number };
export type FrameTarget = 'detail' | 'thumb';
export const HOME_POSTER_HEIGHT = 150;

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

export function selectPhotoShape(frame: PhotoFrame, shape: PhotoShape): PhotoFrame {
  return { ...frame, shape, zoom: shape === 'original' ? 1 : frame.zoom };
}

export function isPhotoFrame(value: unknown): value is PhotoFrame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<PhotoFrame>;
  return typeof frame.sourceRevision === 'string' && frame.sourceRevision.length > 0
    && (frame.shape === 'original' || frame.shape === 'wide' || frame.shape === 'square' || frame.shape === 'portrait')
    && typeof frame.zoom === 'number' && frame.zoom >= 1 && frame.zoom <= 3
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

export function frameRectangles(width: number, height: number, frame: PhotoFrame) {
  const original = { x: 0, y: 0, width, height };
  const aspect = ratios[frame.shape] ?? width / height;
  const detail = cropInside(original, aspect, clamp(frame.zoom, 1, 3), frame.x, frame.y);
  const thumb = cropInside(detail, 1, 1, frame.thumbX, frame.thumbY);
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
  const thumbLocal = cropInside(detailLocal, 1, 1, frame.thumbX, frame.thumbY);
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
