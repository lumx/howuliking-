import { ClipOp, FontSlant, PaintStyle, Skia, StrokeCap, StrokeJoin, TextAlign, type SkCanvas, type SkRect, type SkSVG } from '@shopify/react-native-skia';
import type { photoPlacement, PhotoRect, PhotoSize } from '@/photo-framing';
import { inkColors, type PhotoStroke } from '@/photo-ink';
import { photoTextColors, type PhotoOverlay } from '@/photo-overlays';
import illustrations from '../assets/illustrations.json';

const stickerArt = new Map<string, SkSVG>();
type Ink = { strokes: readonly PhotoStroke[]; placement: ReturnType<typeof photoPlacement> };
type Artwork = { box: SkRect; draw: (canvas: SkCanvas) => void; dispose?: () => void };

// A drag changes only geometry. Lay out text once for the lifetime of the gesture.
export function prepareOverlayArtwork(layers: readonly PhotoOverlay[], detail: PhotoRect) {
  const aspect = detail.width / Math.min(detail.width, detail.height);
  const items = new Map<string, Artwork>();
  try {
    for (const layer of layers) {
      const artwork = overlayArtwork(layer, aspect);
      // Draft recovery can briefly contain a repeated layer id. Release the
      // previous native paragraph before replacing it in the lookup table.
      items.get(layer.id)?.dispose?.();
      items.set(layer.id, artwork);
    }
  } catch (error) {
    for (const artwork of items.values()) artwork.dispose?.();
    throw error;
  }
  return {
    items,
    dispose() {
      for (const artwork of items.values()) artwork.dispose?.();
      items.clear();
    },
  };
}

// Each layer uses the same detail-crop coordinates in the editor and every export.
export function photoOverlayPicture(layers: readonly PhotoOverlay[], detail: PhotoRect, crop: PhotoRect,
  size: PhotoSize, selected?: string, ink?: Ink, prepared?: ReturnType<typeof prepareOverlayArtwork>) {
  const recorder = Skia.PictureRecorder();
  try {
    const bounds = Skia.XYWHRect(0, 0, size.width, size.height);
    const canvas = recorder.beginRecording(bounds);
    canvas.clipRect(bounds, ClipOp.Intersect, true);
    if (ink?.strokes.length) drawPhotoInk(canvas, ink);
    canvas.scale(size.width / crop.width, size.height / crop.height);
    canvas.translate(detail.x - crop.x, detail.y - crop.y);
    const unit = Math.min(detail.width, detail.height);
    for (const layer of layers) {
      canvas.save();
      canvas.translate(layer.x * detail.width, layer.y * detail.height);
      canvas.rotate(layer.rotation, 0, 0);
      canvas.scale(unit * layer.scale / 1000, unit * layer.scale / 1000);
      const cached = prepared?.items.get(layer.id);
      const artwork = cached ?? overlayArtwork(layer, detail.width / unit);
      try {
        artwork.draw(canvas);
        if (layer.id === selected) {
          const paint = Skia.Paint();
          try {
            paint.setColor(Skia.Color('#ffdf28'));
            paint.setStyle(PaintStyle.Stroke);
            paint.setStrokeWidth(1000 / (unit * layer.scale) * crop.width / size.width * 2);
            canvas.drawRRect(Skia.RRectXY(artwork.box, 24, 24), paint);
          } finally {
            paint.dispose();
          }
        }
      } finally {
        if (!cached) artwork.dispose?.();
        canvas.restore();
      }
    }
    return recorder.finishRecordingAsPicture();
  } finally {
    recorder.dispose();
  }
}

function drawPhotoInk(canvas: SkCanvas, { strokes, placement }: Ink) {
  const scale = Math.max(placement.drawWidth, placement.drawHeight);
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setStrokeJoin(StrokeJoin.Round);
  canvas.save();
  canvas.translate(placement.centerX, placement.centerY);
  canvas.rotate(placement.degrees, 0, 0);
  canvas.scale(scale, scale);
  try {
    for (const { points, tool, color, width } of strokes) {
      const first = points[0];
      paint.setColor(Skia.Color(inkColors[color]));
      paint.setAlphaf(tool === 'highlighter' ? 0.42 : 1);
      if (points.length === 1) {
        paint.setStyle(PaintStyle.Fill);
        canvas.drawCircle(first.x, first.y, width / 2, paint);
        continue;
      }
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(width);
      const builder = Skia.PathBuilder.Make();
      try {
        builder.moveTo(first.x, first.y);
        for (let index = 1; index < points.length; index++) builder.lineTo(points[index].x, points[index].y);
        if (tool === 'arrow') {
          const tip = points[1];
          const dx = tip.x - first.x;
          const dy = tip.y - first.y;
          const angle = Math.atan2(dy, dx);
          const head = Math.min(Math.hypot(dx, dy) * 0.45, width * 4.2);
          for (const spread of [-0.57, 0.57]) {
            builder.moveTo(tip.x, tip.y);
            builder.lineTo(tip.x - head * Math.cos(angle + spread), tip.y - head * Math.sin(angle + spread));
          }
        }
        const path = builder.detach();
        try { canvas.drawPath(path, paint); } finally { path.dispose(); }
      } finally {
        builder.dispose();
      }
    }
  } finally {
    canvas.restore();
    paint.dispose();
  }
}

export function photoOverlayAt(layers: readonly PhotoOverlay[], detail: PhotoRect, point: { x: number; y: number }, slop: number) {
  if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return undefined;
  const unit = Math.min(detail.width, detail.height);
  return layers.findLast(layer => {
    const x = (point.x - layer.x) * detail.width;
    const y = (point.y - layer.y) * detail.height;
    const angle = layer.rotation * Math.PI / 180;
    const scale = 1000 / (unit * layer.scale);
    const hitX = (x * Math.cos(angle) + y * Math.sin(angle)) * scale;
    const hitY = (y * Math.cos(angle) - x * Math.sin(angle)) * scale;
    const artwork = overlayArtwork(layer, detail.width / unit);
    const { box } = artwork;
    artwork.dispose?.();
    const margin = slop * scale;
    return hitX >= box.x - margin && hitX <= box.x + box.width + margin
      && hitY >= box.y - margin && hitY <= box.y + box.height + margin;
  });
}

function overlayArtwork(layer: PhotoOverlay, aspect: number): Artwork {
  if (layer.kind === 'sticker') {
    const edge = 340;
    const center = -edge / 2;
    return { box: Skia.XYWHRect(center, center, edge, edge), draw: canvas => {
      let art = stickerArt.get(layer.sticker);
      if (!art) {
        art = Skia.SVG.MakeFromString(illustrations[layer.sticker]) ?? undefined;
        if (!art) throw new Error('Couldn’t open the sticker.');
        stickerArt.set(layer.sticker, art);
      }
      canvas.translate(center, center);
      canvas.drawSvg(art, edge, edge);
      canvas.translate(-center, -center);
    } };
  }

  const emoji = layer.kind === 'emoji';
  const label = !emoji && (layer.look ?? 'label') === 'label';
  const width = emoji ? 500 : Math.min(1000, aspect * 760);
  const backdrop = Skia.Color('#211b2b');
  const builder = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Center, maxLines: emoji ? 1 : 3, ellipsis: '…' });
  let paragraph;
  try {
    builder.pushStyle(emoji ? { fontSize: 280, fontFamilies: ['Apple Color Emoji', 'Noto Color Emoji'] } : {
      color: Skia.Color(photoTextColors[layer.color ?? 'cream']),
      fontSize: 94,
      fontFamilies: layer.look === 'serif' ? ['serif'] : undefined,
      fontStyle: { weight: 700, slant: layer.look === 'italic' ? FontSlant.Italic : undefined },
      shadows: label ? undefined : [{ color: backdrop, blurRadius: 10, offset: { x: 0, y: 5 } }],
    });
    builder.addText(emoji ? layer.emoji : layer.text);
    paragraph = builder.build();
  } finally {
    // Only the web implementation exposes dispose on paragraph builders.
    builder.dispose?.();
  }
  let box: SkRect;
  try {
    paragraph.layout(width);
    const halfWidth = Math.min(width, paragraph.getLongestLine()) / 2 + (label ? 34 : 12);
    const halfHeight = paragraph.getHeight() / 2 + 16;
    box = Skia.XYWHRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
  } catch (error) {
    paragraph.dispose();
    throw error;
  }
  return {
    box,
    draw: canvas => {
      if (label) {
        const paint = Skia.Paint();
        try {
          paint.setColor(backdrop);
          canvas.drawRRect(Skia.RRectXY(box, 24, 24), paint);
        } finally {
          paint.dispose();
        }
      }
      paragraph.paint(canvas, -width / 2, -paragraph.getHeight() / 2);
    },
    dispose: () => paragraph.dispose(),
  };
}

export function composeDecoratedPhoto(jpeg: Uint8Array, layers: readonly PhotoOverlay[], detail: PhotoRect,
  crop: PhotoRect, size: PhotoSize, ink?: Ink) {
  const surface = Skia.Surface.MakeOffscreen(size.width, size.height);
  if (!surface) throw new Error('Couldn’t prepare the photo canvas.');
  try {
    const data = Skia.Data.fromBytes(jpeg);
    try {
      const image = Skia.Image.MakeImageFromEncoded(data);
      if (!image) throw new Error('Couldn’t read the framed photo.');
      try {
        const canvas = surface.getCanvas();
        const picture = photoOverlayPicture(layers, detail, crop, size, undefined, ink);
        const paint = Skia.Paint();
        try {
          canvas.drawImage(image, 0, 0, paint);
          canvas.drawPicture(picture);
          surface.flush();
          return surface.makeImageSnapshot();
        } finally {
          paint.dispose();
          picture.dispose();
        }
      } finally {
        image.dispose();
      }
    } finally {
      data.dispose();
    }
  } finally {
    surface.dispose();
  }
}
