import { useCallback, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { TemplatesApi, type PublicTemplate } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { describeApiError } from '@/api-errors';
import { DoneButton } from '@/components/done-button';
import { ListingCard } from '@/components/template-discovery';
import { Button, Header, Notice, ScrollScreen } from '@/components/ui';
import { useSession } from '@/state';

export default function SharedTemplate() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { sessionId, loading, user } = useSession();
  const router = useRouter();
  return <ScrollScreen>
    <Header title="Shared template" right={<DoneButton />} />
    {loading ? <ActivityIndicator accessibilityLabel="Loading account" /> : user && sessionId ?
      <Detail key={sessionId + id} sessionId={sessionId} owner={user.id} shareId={id} /> :
      <Button label="Sign in to view template" onPress={() => router.push({ pathname: '/(auth)/sign-in', params: { redirect: '/t/' + id } })} />}
  </ScrollScreen>;
}

function Detail({ shareId, sessionId, owner }: { shareId: string; sessionId: string; owner: string }) {
  const router = useRouter();
  const [template, setTemplate] = useState<PublicTemplate>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useFocusEffect(useCallback(() => {
    const request = new AbortController();
    setTemplate(undefined); setError('');
    new TemplatesApi(createApiConfiguration({ sessionId })).getPublicTemplate({ shareId }, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setTemplate(value); }).catch(async cause => {
        const failure = await describeApiError(cause, 'Couldn’t load this template.');
        if (!request.signal.aborted) setError(failure.status === 404 ? 'Template unavailable.' : failure.message);
      });
    return () => { request.abort(); setTemplate(undefined); };
  }, [shareId, sessionId, retry]));
  if (error) return <Notice message={error} action={{ label: 'Retry', onPress: () => setRetry(n => n + 1) }} />;
  if (!template?.listing) return <ActivityIndicator accessibilityLabel="Loading template" />;
  return <ListingCard summary={template.listing} initial={template} sessionId={sessionId} owner={owner}
    onUse={templateId => router.replace({ pathname: '/new-round', params: { templateId } })}
    onAuthor={author => router.push({ pathname: '/templates', params: { author } })}
    onUnavailable={() => { setTemplate(undefined); setError('Template unavailable.'); }} />;
}
