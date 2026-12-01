import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import type { MediaUploadKind } from '@howuliking/api-client';
import { centeredPhotoFrame, integerCrop, integerFrameRectangles, isPhotoFrame, type PhotoFrame, type PhotoRect } from '@/photo-framing';

const minEdge = 80;
const detail = { edge: 1440, bytes: 600 * 1024, quality: 0.88, square: false };
const thumbnail = { edge: 160, bytes: 32 * 1024, quality: 0.82, square: true };
const avatar = { edge: 256, bytes: 96 * 1024, quality: 0.88, square: true };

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

async function encode(image: ImageRef, cap: number, qualities: number[]) {
  for (const compress of qualities) {
    const result = await image.saveAsync({ compress, format: SaveFormat.JPEG });
    const file = new File(result.uri);
    let keep = false;
    try {
      const bytes = await file.bytes();
      const clean = removeMetadata(bytes);
      if (clean.length <= cap) {
        if (clean !== bytes) file.write(clean);
        keep = true;
        return file;
      }
    } finally {
      if (!keep) deletePhotoFile(file);
    }
  }
}

async function prepareVariant(source: ImageRef, limits: typeof detail, crop?: PhotoRect, parent?: PhotoRect) {
  const sourceRect = crop && parent ? integerCrop(crop, parent) : undefined;
  const width = sourceRect?.width ?? source.width;
  const height = sourceRect?.height ?? source.height;
  const shortest = Math.min(width, height);
  if (shortest < minEdge) throw new PhotoPreparationError();
  const context = ImageManipulator.manipulate(source);
  try {
    if (sourceRect) {
      context.crop({ originX: sourceRect.x, originY: sourceRect.y, width: sourceRect.width, height: sourceRect.height });
    } else if (limits.square && source.width !== source.height) {
      context.crop({
        originX: Math.floor((source.width - shortest) / 2),
        originY: Math.floor((source.height - shortest) / 2),
        width: shortest,
        height: shortest,
      });
    }
    if (Math.max(width, height) > limits.edge) {
      context.resize(width >= height ? { width: limits.edge } : { height: limits.edge });
    }
    const image = await context.renderAsync();
    try {
      if (Math.min(image.width, image.height) < minEdge) throw new PhotoPreparationError();
      const first = await encode(image, limits.bytes, [limits.quality, 0.72, 0.64]);
      if (first) return first;
      const smaller = ImageManipulator.manipulate(image);
      try {
        const factor = Math.max(0.8, minEdge / Math.min(image.width, image.height));
        const width = Math.max(minEdge, Math.floor(image.width * factor));
        const height = Math.max(minEdge, Math.floor(image.height * factor));
        if (width === image.width && height === image.height) throw new PhotoPreparationError();
        smaller.resize({ width, height });
        const resized = await smaller.renderAsync();
        try {
          const result = await encode(resized, limits.bytes, [0.72, 0.64]);
          if (result) return result;
        } finally {
          resized.release();
        }
      } finally {
        smaller.release();
      }
      throw new PhotoPreparationError();
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

export async function preparePhoto(uri: string, kind: MediaUploadKind, requestedFrame?: PhotoFrame) {
  const frame = requestedFrame && isPhotoFrame(requestedFrame) ? requestedFrame : centeredPhotoFrame('legacy');
  // Decode enough of a large source to keep a 3x crop useful, while bounding peak memory.
  const bounds = kind === 'ROUND' ? Math.min(4_320, Math.ceil(detail.edge * frame.zoom)) : 1_024;
  let file: File | undefined;
  let preview: File | undefined;
  try {
    const context = ImageManipulator.manipulate(uri, { maxWidth: bounds, maxHeight: bounds });
    try {
      if (frame.rotation) context.rotate(frame.rotation);
      const source = await context.renderAsync();
      try {
        const original = { x: 0, y: 0, width: source.width, height: source.height };
        if (kind === 'ROUND') {
          const { detail: detailCrop, thumb: thumbCrop } = integerFrameRectangles(source.width, source.height, frame);
          file = await prepareVariant(source, detail, detailCrop, original);
          preview = await prepareVariant(source, thumbnail, thumbCrop, original);
        } else {
          const avatarFrame = { ...centeredPhotoFrame(frame.sourceRevision),
            thumbX: frame.thumbX, thumbY: frame.thumbY, thumbZoom: frame.thumbZoom };
          const avatarCrop = integerFrameRectangles(source.width, source.height, avatarFrame).thumb;
          file = await prepareVariant(source, avatar, avatarCrop, original);
        }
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
