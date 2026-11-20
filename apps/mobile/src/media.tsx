import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import { AppState, Image } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import type { MediaVariant } from '@howuliking/api-client';
import { fetchMedia, isApiSessionCurrent } from '@/api';

type ImageProps = ComponentProps<typeof Image>;
type ImageStatus = 'loading' | 'unavailable';
type AuthenticatedImageProps = ImageProps & {
  assetId: string;
  sessionId?: string;
  variant?: MediaVariant;
  fallback?: ReactNode | ((status: ImageStatus, retry: () => void) => ReactNode);
};
const cachePrefix = 'hul-media-';

function newCacheFile() {
  return new File(Paths.cache, `${cachePrefix}${randomUUID()}.jpg`);
}

function deleteCacheFile(file?: File) {
  try { file?.delete(); } catch { /* Cache cleanup is best effort. */ }
}

export function clearAuthenticatedImageCache() {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith(cachePrefix)) deleteCacheFile(entry);
    }
  } catch { /* The cache directory may be unavailable at launch. */ }
}

export function AuthenticatedImage(props: AuthenticatedImageProps) {
  return <SessionImage key={`${props.sessionId}:${props.assetId}:${props.variant}`} {...props} />;
}

function SessionImage({ assetId, sessionId, variant, fallback, onError, ...props }: AuthenticatedImageProps) {
  const [uri, setUri] = useState<string>();
  const [status, setStatus] = useState<ImageStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  useFocusEffect(useCallback(() => {
    if (!sessionId) return;
    let request: AbortController | undefined;
    let display: File | undefined;
    const clear = () => {
      request?.abort();
      request = undefined;
      deleteCacheFile(display);
      display = undefined;
      setUri(undefined);
    };
    const load = async () => {
      if (request || !isApiSessionCurrent(sessionId)) return;
      const next = new AbortController();
      request = next;
      setStatus('loading');
      const current = () => !next.signal.aborted && isApiSessionCurrent(sessionId);
      try {
        const response = await fetchMedia(assetId, sessionId, next.signal, variant);
        if (!response.ok) {
          if (current()) setStatus('unavailable');
          return;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!current()) return;
        display = newCacheFile();
        display.write(bytes);
        setUri(display.uri);
      } catch {
        if (!current()) return;
        deleteCacheFile(display);
        display = undefined;
        setStatus('unavailable');
      }
    };
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void load();
      else clear();
    });
    if (AppState.currentState === 'active' || AppState.currentState === null) void load();
    return () => {
      listener.remove();
      clear();
    };
  }, [assetId, sessionId, variant, attempt]));
  if (!uri) {
    return typeof fallback === 'function'
      ? fallback(sessionId ? status : 'unavailable', () => setAttempt((value) => value + 1))
      : fallback ?? null;
  }
  return <Image {...props} source={{ uri }} onError={(event) => {
    setUri(undefined);
    setStatus('unavailable');
    onError?.(event);
  }} />;
}
