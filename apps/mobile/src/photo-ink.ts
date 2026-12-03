export const inkColors = {
  white: '#fffaf0',
  yellow: '#ffdf28',
  coral: '#ff8177',
  blue: '#82d7ff',
  black: '#201821',
} as const;

export const inkTools = { pen: 'Pen', highlighter: 'Highlighter', arrow: 'Arrow' } as const;
export type InkTool = keyof typeof inkTools;
export type InkColor = keyof typeof inkColors;

export type InkPoint = { x: number; y: number };
export type PhotoStroke = { tool: InkTool; color: InkColor; width: number; points: InkPoint[] };

export const maxPhotoStrokes = 48;
const maxStrokePoints = 256;
const pointLimit = 12;

type SourcePlacement = { centerX: number; centerY: number; drawWidth: number; drawHeight: number; degrees: number };

export function photoInkPoint(point: InkPoint, placement: SourcePlacement): InkPoint {
  const scale = Math.max(placement.drawWidth, placement.drawHeight);
  const x = (point.x - placement.centerX) / scale;
  const y = (point.y - placement.centerY) / scale;
  const angle = placement.degrees * Math.PI / 180;
  const round = (value: number) => Math.round(Math.max(-pointLimit, Math.min(pointLimit, value)) * 100_000) / 100_000;
  return { x: round(x * Math.cos(angle) + y * Math.sin(angle)), y: round(y * Math.cos(angle) - x * Math.sin(angle)) };
}

export function extendPhotoStroke(stroke: PhotoStroke, point: InkPoint) {
  const last = stroke.points.at(-1)!;
  if (Math.hypot(point.x - last.x, point.y - last.y) < stroke.width / 8) return stroke;
  if (stroke.tool === 'arrow') return { ...stroke, points: [stroke.points[0], point] };
  const points = stroke.points.length >= maxStrokePoints ? stroke.points.filter((_, index) => index % 2 === 0) : stroke.points;
  return { ...stroke, points: [...points, point] };
}

export function isPhotoInk(value: unknown): value is PhotoStroke[] {
  return Array.isArray(value) && value.length <= maxPhotoStrokes && value.every((item: unknown) => {
    if (!item || typeof item !== 'object') return false;
    const stroke = item as PhotoStroke;
    return Object.hasOwn(inkTools, stroke.tool) && Object.hasOwn(inkColors, stroke.color)
      && Number.isFinite(stroke.width) && stroke.width > 0 && stroke.width <= 1
      && Array.isArray(stroke.points) && stroke.points.length > 0
      && stroke.points.length <= (stroke.tool === 'arrow' ? 2 : maxStrokePoints)
      && stroke.points.every(point => point && Number.isFinite(point.x) && Math.abs(point.x) <= pointLimit
        && Number.isFinite(point.y) && Math.abs(point.y) <= pointLimit);
  });
}
