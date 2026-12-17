import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import { AppState, Image } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import type { MediaVariant } from '@howuliking/api-client';
import { fetchMedia, isApiSessionCurrent } from '@/api';
import { useFocusedReload } from '@/use-focused-reload';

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

// Share only concurrent reads. A later mount must pass server authorization again.
type Download = { controller: AbortController; readers: number; bytes: Promise<Uint8Array> };
const downloads = new Map<string, Download>();

async function download(assetId: string, sessionId: string, signal: AbortSignal, variant?: MediaVariant) {
  const key = JSON.stringify([sessionId, assetId, variant]);
  let pending = downloads.get(key);
  if (!pending) {
    const controller = new AbortController();
    const bytes = fetchMedia(assetId, sessionId, controller.signal, variant).then(async response => {
      if (!response.ok) throw new Error('Photo unavailable.');
      return new Uint8Array(await response.arrayBuffer());
    }).finally(() => {
      if (downloads.get(key)?.controller === controller) downloads.delete(key);
    });
    pending = { controller, readers: 0, bytes };
    downloads.set(key, pending);
  }
  const shared = pending;
  shared.readers++;
  const release = () => {
    if (--shared.readers === 0 && downloads.get(key) === shared) {
      downloads.delete(key);
      shared.controller.abort();
    }
  };
  signal.addEventListener('abort', release);
  try {
    const bytes = await shared.bytes;
    if (shared.controller.signal.aborted) throw new Error('Photo request cancelled.');
    return bytes;
  } finally {
    signal.removeEventListener('abort', release);
    if (!signal.aborted) release();
  }
}

export function clearAuthenticatedImageCache() {
  for (const entry of downloads.values()) entry.controller.abort();
  downloads.clear();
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
  const retry = useFocusedReload(useCallback(() => {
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
        const bytes = await download(assetId, sessionId, next.signal, variant);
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
  }, [assetId, sessionId, variant]));
  if (!uri) {
    return typeof fallback === 'function'
      ? fallback(sessionId ? status : 'unavailable', retry)
      : fallback ?? null;
  }
  return <Image {...props} source={{ uri }} onError={(event) => {
    setUri(undefined);
    setStatus('unavailable');
    onError?.(event);
  }} />;
}
