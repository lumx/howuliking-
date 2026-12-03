import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, type ImageRef } from 'expo-image-manipulator';
import type { MediaUploadKind } from '@howuliking/api-client';
import { renderFramedJpeg } from '@/render-framed-jpeg';
import { centeredPhotoFrame, exportSize, frameRectangles, isPhotoFrame, photoPlacement, photoSizeAfterRotation, type PhotoFrame, type PhotoRect } from '@/photo-framing';
import { isPhotoInk, type PhotoStroke } from '@/photo-ink';
import type { PhotoOverlay } from '@/photo-overlays';

const detail = { edge: 1440, bytes: 600 * 1024, quality: 0.88 };
const thumbnail = { edge: 160, bytes: 32 * 1024, quality: 0.82 };
const avatar = { edge: 256, bytes: 96 * 1024, quality: 0.88 };

export class PhotoPreparationError extends Error {
  constructor() {
    super('This photo couldn’t be prepared. Choose a different photo.');
  }
}

export function deletePhotoFile(file?: File) {
  try { file?.delete(); } catch { /* Temporary files can also be reclaimed by the OS. */ }
}

// Strip ancillary metadata from the native JPEG encoder while preserving color information.
function removeMetadata(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new PhotoPreparationError();
  const output = new Uint8Array(bytes.length);
  output.set(bytes.subarray(0, 2));
  let written = 2;
  let position = 2;
  let inScan = false;
  while (position < bytes.length) {
    const start = position;
    if (inScan) {
      while (position < bytes.length && bytes[position] !== 0xff) position++;
      output.set(bytes.subarray(start, position), written);
      written += position - start;
    }
    const markerStart = position;
    if (bytes[position++] !== 0xff) throw new PhotoPreparationError();
    while (bytes[position] === 0xff) position++;
    const marker = bytes[position++];
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) {
      output.set(bytes.subarray(markerStart, position), written);
      written += position - markerStart;
      continue;
    }
    if (marker === 0xd9 && position === bytes.length) {
      output.set(bytes.subarray(markerStart), written);
      return written + position - markerStart === bytes.length ? bytes
        : output.subarray(0, written + position - markerStart);
    }
    const length = (bytes[position] << 8) | bytes[position + 1];
    const end = position + length;
    if (length < 2 || end > bytes.length) throw new PhotoPreparationError();
    const ancillary = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    const signature = (value: string) => [...value].every((char, i) => bytes[position + 2 + i] === char.charCodeAt(0));
    const color = (marker === 0xe0 && length === 16 && signature('JFIF\0') && !bytes[end - 2] && !bytes[end - 1])
      || (marker === 0xe2 && length > 16 && signature('ICC_PROFILE\0'))
      || (marker === 0xee && length === 14 && signature('Adobe'));
    if (!ancillary || color) {
      output.set(bytes.subarray(markerStart, end), written);
      written += end - markerStart;
    }
    inScan = marker === 0xda;
    position = end;
  }
  throw new PhotoPreparationError();
}

async function prepareVariant(source: ImageRef, frame: PhotoFrame, crop: PhotoRect, limits: typeof detail,
  overlays?: readonly PhotoOverlay[], overlayFrame = crop, strokes?: PhotoStroke[]) {
  const compositor = overlays?.length || strokes?.length ? await import('@/render-photo-overlays') : undefined;
  const jpegFormat = compositor ? (await import('@shopify/react-native-skia')).ImageFormat.JPEG : undefined;
  let size = exportSize(crop, limits.edge);
  for (;;) {
    const placement = photoPlacement(source, frame, crop, size);
    const composition = compositor
      ? compositor.composeDecoratedPhoto(await renderFramedJpeg(source, placement, 1), overlays ?? [], overlayFrame, crop, size,
        strokes?.length ? { strokes, placement } : undefined)
      : undefined;
    try {
      for (const quality of [limits.quality, 0.72, 0.64]) {
        const jpeg = composition ? composition.encodeToBytes(jpegFormat, Math.round(quality * 100))
          : await renderFramedJpeg(source, placement, quality);
        const clean = removeMetadata(jpeg);
        if (clean.length > limits.bytes) continue;
        const file = new File(Paths.cache, randomUUID() + '.jpg');
        try {
          await file.write(clean);
          return file;
        } catch (error) {
          deletePhotoFile(file);
          throw error;
        }
      }
    } finally {
      composition?.dispose();
    }
    const next = exportSize(crop, Math.max(Math.ceil(80 * Math.max(crop.width, crop.height) / Math.min(crop.width, crop.height)),
      Math.floor(Math.max(size.width, size.height) * 0.8)));
    if (Math.max(next.width, next.height) >= Math.max(size.width, size.height)) throw new PhotoPreparationError();
    size = next;
  }
}

export async function preparePhoto(uri: string, kind: MediaUploadKind, requestedFrame?: PhotoFrame,
  onStepComplete?: () => void, overlays?: readonly PhotoOverlay[]) {
  const frame = requestedFrame && isPhotoFrame(requestedFrame) ? requestedFrame : centeredPhotoFrame('legacy');
  // Decode enough of a large source to keep a 3x crop useful, while bounding peak memory.
  const bounds = kind === 'ROUND' ? Math.min(4_320, Math.ceil(detail.edge * Math.max(1, frame.zoom))) : 1_024;
  let file: File | undefined;
  let preview: File | undefined;
  try {
    const context = ImageManipulator.manipulate(uri, { maxWidth: bounds, maxHeight: bounds });
    try {
      const source = await context.renderAsync();
      try {
        onStepComplete?.();
        const size = photoSizeAfterRotation(source, frame.rotation);
        const crops = frameRectangles(size.width, size.height, frame);
        if (kind === 'ROUND') {
          const strokes = isPhotoInk(frame.ink) ? frame.ink : undefined;
          file = await prepareVariant(source, frame, crops.detail, detail, overlays, crops.detail, strokes);
          onStepComplete?.();
          preview = await prepareVariant(source, frame, crops.thumb, thumbnail, overlays, crops.detail, strokes);
        } else {
          file = await prepareVariant(source, frame, crops.thumb, avatar);
        }
        onStepComplete?.();
        return { file, thumbnail: preview };
      } finally {
        source.release();
      }
    } finally {
      context.release();
    }
  } catch {
    deletePhotoFile(file);
    deletePhotoFile(preview);
    throw new PhotoPreparationError();
  }
}
