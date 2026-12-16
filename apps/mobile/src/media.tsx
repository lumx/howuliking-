import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import { AppState, Image } from 'react-native';
import type { MediaVariant } from '@howuliking/api-client';
import { readMedia } from './media-download';
import { isApiSessionCurrent } from '@/api';
import { useFocusedReload } from '@/use-focused-reload';

type ImageProps = ComponentProps<typeof Image>;
type ImageStatus = 'loading' | 'unavailable';
type AuthenticatedImageProps = ImageProps & {
  assetId: string;
  sessionId?: string;
  variant?: MediaVariant;
  templateShare?: string;
  fallback?: ReactNode | ((status: ImageStatus, retry: () => void) => ReactNode);
};
export { clearAuthenticatedImageCache } from './media-download';

// One native subscription for all currently focused images, including lists.
const listeners = new Set<(active: boolean) => void>();
let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
function observeImages(listener: (active: boolean) => void) {
  listeners.add(listener);
  subscription ??= AppState.addEventListener('change', state => {
    for (const handle of listeners) handle(state === 'active');
  });
  listener(AppState.currentState === 'active' || AppState.currentState === null);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}

export function AuthenticatedImage(props: AuthenticatedImageProps) {
  return <SessionImage key={`${props.sessionId}:${props.assetId}:${props.variant}:${props.templateShare}`} {...props} />;
}

function SessionImage({ assetId, sessionId, variant, templateShare, fallback, onError, ...props }: AuthenticatedImageProps) {
  const [uri, setUri] = useState<string>();
  const [status, setStatus] = useState<ImageStatus>('loading');
  const retry = useFocusedReload(useCallback(() => {
    if (!sessionId) return;
    let request: AbortController | undefined;
    const clear = () => {
      request?.abort();
      request = undefined;
      setUri(undefined);
    };
    const load = async () => {
      if (request || !isApiSessionCurrent(sessionId)) return;
      const next = new AbortController();
      request = next;
      setStatus('loading');
      const current = () => !next.signal.aborted && isApiSessionCurrent(sessionId);
      try {
        const source = await readMedia(assetId, sessionId, next.signal, variant, templateShare);
        if (current()) setUri(source);
        else next.abort();
      } catch {
        if (!current()) return;
        next.abort();
        setStatus('unavailable');
      }
    };
    const unsubscribe = observeImages(active => {
      if (active) void load();
      else clear();
    });
    return () => {
      unsubscribe();
      clear();
    };
  }, [assetId, sessionId, variant, templateShare]));
  if (!uri) {
    return typeof fallback === 'function'
      ? fallback(sessionId ? status : 'unavailable', retry)
      : fallback ?? null;
  }
  return <Image resizeMethod="resize" {...props} source={{ uri }} onError={(event) => {
    setUri(undefined);
    setStatus('unavailable');
    onError?.(event);
  }} />;
}
