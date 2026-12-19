import { accessDenialStatus } from '@/api-errors';
import { onRetryDue } from '@/client-policy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ActivityIndicator, AppState, Text } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CreatorModerationApi } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { ActionRow, Button, ErrorState, Notice, RowGroup, ScreenHeader, ScrollScreen, TextField } from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { moderationReturnPath } from '@/auth-return';
import { useSession } from '@/state';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';

const surfaces = { ROUND: 'Round', AVATAR: 'Profile photo', PHOTO: 'Round photo', TEMPLATE: 'Shared template' };
const states = { REMOVED: 'Removed', PENDING: 'Appeal awaiting review', UPHELD: 'Removal upheld', OVERTURNED: 'Removal overturned' };

export default function ModerationDecisions() {
  const { sessionId, loading, demoMode } = useSession();
  const router = useRouter();
  const styles = useSettingsStyles();
  const { id, readNotificationId } = useLocalSearchParams<{ id?: string; readNotificationId?: string }>();
  if (loading) return <ActivityIndicator />;
  if (!sessionId) return <Redirect href={{ pathname: '/(auth)/sign-in',
    params: { redirect: moderationReturnPath(id, readNotificationId) } }} />;
  if (demoMode) return <ScrollScreen accent="moderation">
    <ScreenHeader banner="moderation" title="Moderation decisions" back={{ onPress: () => exitScreen(router, '/settings') }} />
    <Text style={styles.detail}>There are no moderation decisions for this demo account.</Text>
  </ScrollScreen>;
  return <Decisions key={sessionId + (id ?? '')} sessionId={sessionId} id={id} readNotificationId={readNotificationId} />;
}

function Decisions({ sessionId, id, readNotificationId }: { sessionId: string; id?: string; readNotificationId?: string }) {
  const client = useMemo(() => new CreatorModerationApi(createApiConfiguration({ sessionId })), [sessionId]);
  const router = useRouter();
  const styles = useSettingsStyles();
  // Private to this account and route. Backgrounding discards every page.
  const [cache] = useState(() => new QueryClient({ defaultOptions: { queries: {
    retry: false, enabled: false, networkMode: 'always', gcTime: 0,
  } } }));
  const visible = useRef(false);
  const [hidden, setHidden] = useState(true);
  const [now, setNow] = useState(Date.now);
  const [note, setNote] = useState('');
  const { busy, error, perform } = useSettingsAction();
  const { data: warnings = [], refetch: loadWarnings } = useQuery({
    queryKey: ['warnings'], queryFn: ({ signal }) => client.listMyModerationWarnings({ signal }),
  }, cache);
  const { data, isLoadingError, isFetchingNextPage, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ['decisions', id],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam: cursor }) => {
      if (id) return { rows: [await client.getMyModerationDecision({ id }, { signal })], cursor: undefined };
      const page = await client.listMyModerationDecisionsRaw({ cursor }, { signal });
      return { rows: await page.value(), cursor: page.raw.headers.get('X-Next-Cursor') || undefined };
    },
    getNextPageParam: page => page.cursor,
  }, cache);
  const refresh = useCallback(() => {
    if (!id) void loadWarnings();
    void refetch().then(({ data, error }) => {
      if (!id || !visible.current) return;
      const decision = data?.pages[0]?.rows[0];
      if ((decision && (decision.state !== 'REMOVED' || decision.appealUntil.getTime() <= Date.now())) ||
          (error && accessDenialStatus(error))) setNote('');
    });
  }, [id, loadWarnings, refetch]);
  useFocusEffect(useCallback(() => {
    let hiddenAt: number | undefined;
    function hide() {
      hiddenAt ??= Date.now();
      visible.current = false;
      setHidden(true);
      void cache.resetQueries();
    }
    function show() {
      if (hiddenAt !== undefined && Date.now() - hiddenAt >= 300_000) setNote('');
      hiddenAt = undefined;
      visible.current = true;
      setHidden(false);
      setNow(Date.now());
      refresh();
    }
    if (AppState.currentState == null || AppState.currentState === 'active') show();
    const listener = AppState.addEventListener('change', state => state === 'active' ? show() : hide());
    return () => { hide(); listener.remove(); };
  }, [cache, refresh]));
  const active = !hidden && isApiSessionCurrent(sessionId);
  const items = active ? data?.pages.flatMap(page => page.rows) : undefined;
  const item = id ? items?.[0] : undefined;
  useMarkActivityAfterLoad(readNotificationId, Boolean(item));
  const deadline = item?.state === 'REMOVED' ? item.appealUntil.getTime() : undefined;
  useEffect(() => {
    if (deadline === undefined) return;
    return onRetryDue(deadline, () => {
      setNow(Date.now());
      setNote('');
    });
  }, [deadline]);
  const appeal = () => void perform(async () => {
    if (!id) return;
    const updated = await client.appealMyModerationDecision({ id, creatorAppealInput: { explanation: note.trim() || undefined } });
    if (visible.current && isApiSessionCurrent(sessionId)) {
      void cache.cancelQueries();
      cache.setQueryData(['decisions', id], { pages: [{ rows: [updated] }], pageParams: [undefined] });
      setNote('');
    }
  });

  return <ScrollScreen keyboard accent="moderation">
    <ScreenHeader banner="moderation" title={item?.roundTitle || (id ? 'Moderation decision' : 'Moderation decisions')} back={{ onPress: () => exitScreen(router, '/settings') }} />
    {active && warnings.map(warning => <Notice key={warning.id} persistent
      message={`Policy warning · ${warning.issuedAt.toLocaleDateString()}\n${warning.message}`} />)}
    {isLoadingError ? <ErrorState message="Couldn’t load your moderation decisions." action={{ label: 'Try again', onPress: refresh }} />
      : !items ? <ActivityIndicator /> : item ? <>
        <Text style={styles.name}>{surfaces[item.surface]} · {states[item.state]}</Text>
        <Text style={styles.detail}>{item.decidedAt.toLocaleDateString()} · {item.reason}</Text>
        {item.state === 'OVERTURNED' && item.roundId && <Button label="Open round"
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: item.roundId! } })} />}
        {item.resolution && <Text style={styles.detail}>{item.resolution}</Text>}
        {item.state === 'REMOVED' && (item.appealUntil.getTime() > now ? <>
          <Text style={styles.detail}>Request a human review by {item.appealUntil.toLocaleString()}.</Text>
          <TextField label="Explanation (optional)" multiline maxLength={1000} value={note} onChangeText={setNote} />
          <Button label="Request review" disabled={busy} onPress={appeal} />
        </> : <Text style={styles.detail}>The appeal window has ended.</Text>)}
      </> : items.length ? <>
        <RowGroup>{items.map(row => <ActionRow key={row.id}
          label={row.roundTitle || surfaces[row.surface]}
          detail={[row.roundTitle && surfaces[row.surface], states[row.state], row.decidedAt.toLocaleDateString(),
            row.state === 'REMOVED' && row.appealUntil.getTime() > now && 'Appeal by ' + row.appealUntil.toLocaleDateString()]
            .filter(Boolean).join(' · ')}
          onPress={() => router.push({ pathname: '/moderation-decisions', params: { id: row.id } })} />)}</RowGroup>
        {hasNextPage && <Button label={isFetchingNextPage ? 'Loading…' : isFetchNextPageError ? 'Retry loading older decisions' : 'Load older decisions'}
          variant="secondary" disabled={isFetchingNextPage} onPress={() => void fetchNextPage({ cancelRefetch: false })} />}
      </>
      : warnings.length ? null : <Text style={styles.detail}>You have no moderation decisions.</Text>}
    {error && <Notice message={error} />}
  </ScrollScreen>;
}
