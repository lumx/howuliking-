import { useEffect, useState, type ComponentProps } from 'react';
import { Image } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { fetchMedia } from '@/api';

type ImageProps = ComponentProps<typeof Image>;
const cachePrefix = 'hul-media-';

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

export function AuthenticatedImage({ assetId, sessionId, ...props }: ImageProps & { assetId: string; sessionId?: string }) {
  return <SessionImage key={`${sessionId}:${assetId}`} assetId={assetId} sessionId={sessionId} {...props} />;
}

function SessionImage({ assetId, sessionId, ...props }: ImageProps & { assetId: string; sessionId?: string }) {
  const [uri, setUri] = useState<string>();
  useEffect(() => {
    if (!sessionId) return;
    const request = new AbortController();
    let file: File | undefined;
    let keepFile = false;
    void fetchMedia(assetId, sessionId, request.signal).then(async (response) => {
      if (!response.ok) throw new Error('Could not load the photo.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (request.signal.aborted) return;
      file = new File(Paths.cache, `${cachePrefix}${randomUUID()}.jpg`);
      await file.write(bytes);
      if (!request.signal.aborted) {
        keepFile = true;
        setUri(file.uri);
      }
    }).catch(() => {
      if (!request.signal.aborted) setUri(undefined);
    }).finally(() => {
      if (!keepFile) deleteCacheFile(file);
    });
    return () => {
      request.abort();
      deleteCacheFile(file);
    };
  }, [assetId, sessionId]);
  return <Image {...props} source={uri ? { uri } : undefined} />;
}
