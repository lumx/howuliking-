import { useEffect, useRef, useState } from 'react';
import { DiscoveryApi, TemplatesApi } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { IconButton, Notice } from '@/design-system/ui';

export function writeTemplateFavourite(client: DiscoveryApi, shareId: string, favourite: boolean, signal?: AbortSignal) {
  return favourite ? client.favouriteTemplate({ shareId }, { signal }) : client.unfavouriteTemplate({ shareId }, { signal });
}

export function TemplateFavouriteButton({ name, favourited, onPress, disabled, color }: {
  name: string; favourited?: boolean; onPress: () => void; disabled?: boolean; color?: string;
}) {
  return <IconButton label={favourited ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
    icon={favourited ? 'heart' : 'heart-outline'} color={color} selected={favourited} disabled={disabled} onPress={onPress} />;
}

async function readFavourite(sessionId: string, shareId: string, signal: AbortSignal) {
  const { listing } = await new TemplatesApi(createApiConfiguration({ sessionId })).getPublicTemplate({ shareId }, { signal });
  return listing?.listed ? listing.favourited : undefined;
}

export function OwnedTemplateFavourite({ name, sessionId, shareId, disabled }: { name: string; sessionId: string; shareId: string; disabled?: boolean }) {
  const [favourited, setFavourited] = useState<boolean>();
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController>(undefined);
  const writing = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    active.current = request;
    void readFavourite(sessionId, shareId, request.signal).then(result => {
      if (!request.signal.aborted && isApiSessionCurrent(sessionId)) setFavourited(result);
    }).catch(async cause => {
      if (request.signal.aborted) return;
      const problem = await describeApiError(cause, 'Couldn’t load the favourite state.');
      if (!request.signal.aborted && isApiSessionCurrent(sessionId)) setError(problem.message);
    });
    return () => request.abort();
  }, [sessionId, shareId, attempt]);

  async function toggle() {
    const request = active.current;
    if (!request || request.signal.aborted || !isApiSessionCurrent(sessionId) || writing.current || favourited === undefined) return;
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    const requested = !favourited;
    writing.current = true;
    setUpdating(true);
    setError(undefined);
    try {
      await writeTemplateFavourite(new DiscoveryApi(createApiConfiguration({ sessionId })), shareId, requested, request.signal);
      if (current()) setFavourited(requested);
    } catch (cause) {
      if (!current()) return;
      const problem = await describeApiError(cause, 'Couldn’t update favourites. Try again.');
      const actual = await readFavourite(sessionId, shareId, request.signal).catch(() => undefined);
      if (current()) {
        setFavourited(actual);
        if (actual !== requested) setError(problem.message);
      }
    } finally {
      writing.current = false;
      if (current()) setUpdating(false);
    }
  }

  return <>
    <TemplateFavouriteButton name={name} favourited={favourited} onPress={() => void toggle()}
      disabled={disabled || updating || favourited === undefined} />
    {error && <Notice transient message={error} action={favourited === undefined ? { label: 'Retry', onPress: () => {
      setError(undefined);
      setAttempt(n => n + 1);
    } } : undefined} />}
  </>;
}
