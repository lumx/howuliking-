import { useCallback, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { TemplatesApi, type PublicTemplate } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { GalleryBack, IdentityPoster } from '@/design-system/art';
import { exitScreen } from '@/features/navigation/done-button';
import { ListingCard } from '@/features/templates/discovery/listing-card';
import { publicTemplateUnavailable } from '@/features/templates/discovery/constants';
import { Button, ErrorState, Header, ScrollScreen } from '@/design-system/ui';
import { useSession } from '@/state';
import { useFocusedReload } from '@/use-focused-reload';

export default function SharedTemplate() {
  const { id, picker } = useLocalSearchParams<{ id: string; picker?: string }>();
  const { sessionId, loading, user, demoMode, sessionError, reloadProfile } = useSession();
  const router = useRouter();
  if (!loading && !sessionError && sessionId && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/t/' + id } }} />;
  }
  const signedOut = !loading && !sessionError && (!user || !sessionId);
  const banner = signedOut ? undefined : 'templates';
  return <ScrollScreen accent={banner}>
    <GalleryBack onPress={() => exitScreen(router)} />
    {signedOut && <IdentityPoster />}
    <Header banner={banner} title="Shared template" subtitle={signedOut ? 'Sign in to see the questions and use them in a round.' : undefined} />
    {loading ? <ActivityIndicator accessibilityLabel="Loading account" /> : sessionError ?
      <ErrorState message="Couldn’t load your account." action={{ label: 'Try again', onPress: () => { void reloadProfile(); } }} /> : demoMode ?
      <ErrorState message="Shared links aren’t available in the demo."
        action={{ label: 'Browse templates', onPress: () => router.replace({ pathname: '/templates', params: { picker } }) }} /> : user && sessionId ?
      <Detail key={JSON.stringify([sessionId, user.id, id])} sessionId={sessionId} owner={user.id} shareId={id} picker={picker} /> :
      <Button label="Continue with email" onPress={() => router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/t/' + id } })} />}
  </ScrollScreen>;
}

function Detail({ shareId, sessionId, owner, picker }: { shareId: string; picker?: string; sessionId: string; owner: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<{ template: PublicTemplate; signal: AbortSignal }>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const retry = useFocusedReload(useCallback(() => {
    const request = new AbortController();
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    setDetail(undefined); setError(''); setUnavailable(false);
    new TemplatesApi(createApiConfiguration({ sessionId })).getPublicTemplate({ shareId }, { signal: request.signal })
      .then(template => {
        if (!current()) return;
        if (!template.listing) throw new Error('Missing listing');
        setDetail({ template, signal: request.signal });
      }).catch(async cause => {
        if (!current()) return;
        const failure = await describeApiError(cause, 'Couldn’t load this template.');
        if (!current()) return;
        if (publicTemplateUnavailable(failure.status)) setUnavailable(true);
        else setError(failure.message);
      });
    return () => { request.abort(); setDetail(undefined); };
  }, [shareId, sessionId]));
  if (unavailable) return <ErrorState message="This template is no longer available to this account."
    action={{ label: 'Go to Templates', onPress: () => router.replace({ pathname: '/templates', params: { picker } }) }} />;
  if (error) return <ErrorState message={error} action={{ label: 'Retry', onPress: retry }} />;
  if (!detail?.template.listing) return <ActivityIndicator accessibilityLabel="Loading template" />;
  return <ListingCard picker={picker} summary={detail.template.listing} initial={detail.template} signal={detail.signal} sessionId={sessionId} owner={owner}
    onUse={templateId => router.dismissTo({ pathname: '/new-round', params: { templateId, selection: randomUUID() } })}
    onAuthor={author => router.push({ pathname: '/templates', params: { author, picker } })}
    onUnavailable={() => { setDetail(undefined); setUnavailable(true); }} />;
}
