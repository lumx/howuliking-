import type { ImageRef } from 'expo-image-manipulator';
import type { photoPlacement } from './photo-framing';

export async function renderFramedJpeg(image: ImageRef, frame: ReturnType<typeof photoPlacement>, quality: number) {
  const output = document.createElement('canvas');
  output.width = frame.width;
  output.height = frame.height;
  try {
    const ctx = output.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, output.width, output.height);
    ctx.translate(frame.centerX, frame.centerY);
    ctx.rotate(frame.degrees * Math.PI / 180);
    ctx.drawImage((image as ImageRef & { canvas: HTMLCanvasElement }).canvas,
      -frame.drawWidth / 2, -frame.drawHeight / 2, frame.drawWidth, frame.drawHeight);
    const blob = await new Promise<Blob>((resolve, reject) => {
      output.toBlob(value => value ? resolve(value) : reject(new Error('JPEG encoding failed')), 'image/jpeg', quality);
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    output.width = output.height = 0;
  }
}
