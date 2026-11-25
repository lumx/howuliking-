import { useCallback, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { TemplatesApi, type PublicTemplate } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { GalleryBack, IdentityPoster } from '@/components/gallery-art';
import { exitScreen } from '@/components/done-button';
import { ListingCard, publicTemplateUnavailable } from '@/components/template-discovery';
import { Button, Header, Notice, ScrollScreen } from '@/components/ui';
import { useSession } from '@/state';

export default function SharedTemplate() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { sessionId, loading, user, sessionError, reloadProfile } = useSession();
  const router = useRouter();
  if (!loading && !sessionError && sessionId && user && !user.username) {
    return <Redirect href={{ pathname: '/(auth)/profile-setup', params: { redirect: '/t/' + id } }} />;
  }
  const signedOut = !loading && !sessionError && (!user || !sessionId);
  return <ScrollScreen>
    <GalleryBack onPress={() => exitScreen(router)} />
    {signedOut && <IdentityPoster />}
    <Header title="Shared template" subtitle={signedOut ? 'Sign in to see the questions and use them in a round.' : undefined} />
    {loading ? <ActivityIndicator accessibilityLabel="Loading account" /> : sessionError ?
      <Notice message="Couldn’t load your account." action={{ label: 'Try again', onPress: () => { void reloadProfile(); } }} /> : user && sessionId ?
      <Detail key={JSON.stringify([sessionId, user.id, id])} sessionId={sessionId} owner={user.id} shareId={id} /> :
      <Button label="Continue with email" onPress={() => router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/t/' + id } })} />}
  </ScrollScreen>;
}

function Detail({ shareId, sessionId, owner }: { shareId: string; sessionId: string; owner: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<{ template: PublicTemplate; signal: AbortSignal }>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  useFocusEffect(useCallback(() => {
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
  }, [shareId, sessionId, retry]));
  if (unavailable) return <Notice tone="info" message="This template is no longer available to this account."
    action={{ label: 'Go to Templates', onPress: () => router.replace('/templates') }} />;
  if (error) return <Notice message={error} action={{ label: 'Retry', onPress: () => setRetry(n => n + 1) }} />;
  if (!detail?.template.listing) return <ActivityIndicator accessibilityLabel="Loading template" />;
  return <ListingCard summary={detail.template.listing} initial={detail.template} signal={detail.signal} sessionId={sessionId} owner={owner}
    onUse={templateId => router.replace({ pathname: '/new-round', params: { templateId } })}
    onAuthor={author => router.push({ pathname: '/templates', params: { author } })}
    onUnavailable={() => { setDetail(undefined); setUnavailable(true); }} />;
}
