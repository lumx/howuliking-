import { ClipOp, PaintStyle, Skia, TextAlign, type SkCanvas, type SkSVG } from '@shopify/react-native-skia';
import type { PhotoRect, PhotoSize } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';
import illustrations from '../assets/illustrations.json';

const stickerArt = new Map<string, SkSVG>();
const textInk = () => Skia.Color('#fffaf0');
const textBackground = () => Skia.Color('#211b2b');

// Each layer uses the same detail-crop coordinates in the editor and every export.
export function photoOverlayPicture(layers: readonly PhotoOverlay[], detail: PhotoRect, crop: PhotoRect,
  size: PhotoSize, selected?: string) {
  const recorder = Skia.PictureRecorder();
  const bounds = Skia.XYWHRect(0, 0, size.width, size.height);
  const canvas = recorder.beginRecording(bounds);
  canvas.clipRect(bounds, ClipOp.Intersect, true);
  canvas.scale(size.width / crop.width, size.height / crop.height);
  canvas.translate(detail.x - crop.x, detail.y - crop.y);
  const unit = Math.min(detail.width, detail.height);
  for (const layer of layers) {
    canvas.save();
    canvas.translate(layer.x * detail.width, layer.y * detail.height);
    canvas.rotate(layer.rotation, 0, 0);
    canvas.scale(unit * layer.scale / 1000, unit * layer.scale / 1000);
    const box = layer.kind === 'text' ? drawCaption(canvas, layer.text, Math.min(1000, detail.width / unit * 760))
      : drawSticker(canvas, layer.sticker);
    if (layer.id === selected) {
      const paint = Skia.Paint();
      paint.setColor(Skia.Color('#ffdf28'));
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(1000 / (unit * layer.scale) * crop.width / size.width * 2);
      canvas.drawRRect(Skia.RRectXY(box, 24, 24), paint);
      paint.dispose();
    }
    canvas.restore();
  }
  const picture = recorder.finishRecordingAsPicture();
  recorder.dispose();
  return picture;
}

function drawCaption(canvas: SkCanvas, text: string, width: number) {
  const builder = Skia.ParagraphBuilder.Make({ textAlign: TextAlign.Center, maxLines: 3, ellipsis: '…' });
  builder.pushStyle({ color: textInk(), fontSize: 94, fontStyle: { weight: 700 } });
  builder.addText(text);
  const paragraph = builder.build();
  paragraph.layout(width);
  const halfWidth = Math.min(width, paragraph.getLongestLine()) / 2 + 34;
  const halfHeight = paragraph.getHeight() / 2 + 16;
  const box = Skia.XYWHRect(-halfWidth, -halfHeight, halfWidth * 2, halfHeight * 2);
  const paint = Skia.Paint();
  paint.setColor(textBackground());
  canvas.drawRRect(Skia.RRectXY(box, 24, 24), paint);
  paragraph.paint(canvas, -width / 2, -paragraph.getHeight() / 2);
  paragraph.dispose();
  paint.dispose();
  return box;
}

function drawSticker(canvas: SkCanvas, sticker: Extract<PhotoOverlay, { kind: 'sticker' }>['sticker']) {
  let art = stickerArt.get(sticker);
  if (!art) {
    art = Skia.SVG.MakeFromString(illustrations[sticker]) ?? undefined;
    if (!art) throw new Error('Couldn’t open the sticker.');
    stickerArt.set(sticker, art);
  }
  const edge = 340;
  const center = -edge / 2;
  canvas.save();
  canvas.translate(center, center);
  canvas.drawSvg(art, edge, edge);
  canvas.restore();
  return Skia.XYWHRect(center, center, edge, edge);
}

export function composeDecoratedPhoto(jpeg: Uint8Array, layers: readonly PhotoOverlay[], detail: PhotoRect,
  crop: PhotoRect, size: PhotoSize) {
  const surface = Skia.Surface.MakeOffscreen(size.width, size.height);
  if (!surface) throw new Error('Couldn’t prepare the photo canvas.');
  try {
    const data = Skia.Data.fromBytes(jpeg);
    try {
      const image = Skia.Image.MakeImageFromEncoded(data);
      if (!image) throw new Error('Couldn’t read the framed photo.');
      try {
        const canvas = surface.getCanvas();
        const picture = photoOverlayPicture(layers, detail, crop, size);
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
