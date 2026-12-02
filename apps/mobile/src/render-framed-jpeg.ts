import { requireNativeModule } from 'expo';
import type { ImageRef } from 'expo-image-manipulator';
import type { photoPlacement } from './photo-framing';

type Renderer = { jpeg(image: ImageRef, placement: ReturnType<typeof photoPlacement>, quality: number): Promise<Uint8Array> };

export function renderFramedJpeg(...args: Parameters<Renderer['jpeg']>) {
  return requireNativeModule<Renderer>('HowULikingPhotoFrame').jpeg(...args);
}
