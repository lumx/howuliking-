import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CreatorModerationApi, type CreatorDecision, type CreatorWarning } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { ActionRow, Button, ErrorState, Notice, RowGroup, ScreenHeader, ScrollScreen, TextField } from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { moderationReturnPath } from '@/auth-return';
import { useSession } from '@/state';
import { useFocusedReload } from '@/use-focused-reload';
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
  const [items, setItems] = useState<CreatorDecision[]>();
  const [warnings, setWarnings] = useState<CreatorWarning[]>([]);
  const [failed, setFailed] = useState(false);
  const visible = useRef(false);
  const [cursor, setCursor] = useState<string>();
  const [paging, setPaging] = useState(false);
  const [pageFailed, setPageFailed] = useState(false);
  const nextRequest = useRef<AbortController | null>(null);
  const [now, setNow] = useState(Date.now);
  const [note, setNote] = useState('');
  const { busy, error, perform } = useSettingsAction();
  const refresh = useFocusedReload(useCallback(() => {
    let request = new AbortController();
    let hiddenAt: number | undefined;
    function hide() {
      hiddenAt ??= Date.now();
      visible.current = false;
      request.abort();
      nextRequest.current?.abort();
      nextRequest.current = null;
      setItems(undefined);
      setWarnings([]);
      setCursor(undefined);
      setPaging(false);
      setPageFailed(false);
    }
    function load() {
      if (hiddenAt !== undefined && Date.now() - hiddenAt >= 300_000) setNote('');
      hiddenAt = undefined;
      visible.current = true;
      setNow(Date.now());
      request.abort();
      request = new AbortController();
      const { signal } = request;
      setItems(undefined);
      setFailed(false);
      setWarnings([]);
      if (!id) {
        void client.listMyModerationWarnings({ signal }).then(rows => {
          if (!signal.aborted && isApiSessionCurrent(sessionId)) setWarnings(rows);
        }).catch(() => {
          // Older servers only expose the decisions list. Keep appeals available.
        });
      }
      async function read() {
        if (id) {
          const decision = await client.getMyModerationDecision({ id }, { signal });
          if (signal.aborted || !isApiSessionCurrent(sessionId)) return;
          if (decision.state !== 'REMOVED' || decision.appealUntil.getTime() <= Date.now()) setNote('');
          setItems([decision]);
        } else {
          const page = await client.listMyModerationDecisionsRaw({}, { signal });
          const rows = await page.value();
          if (signal.aborted || !isApiSessionCurrent(sessionId)) return;
          setItems(rows);
          setCursor(page.raw.headers.get('X-Next-Cursor') || undefined);
        }
      }
      void read().catch((cause) => {
        if (signal.aborted) return;
        if ([401, 403, 404].includes(cause?.response?.status)) setNote('');
        setFailed(true);
      });
    }
    load();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') load();
      else hide();
    });
    return () => { hide(); listener.remove(); };
  }, [client, id, sessionId]));
  async function loadMore() {
    if (!cursor || !visible.current || nextRequest.current) return;
    const request = new AbortController();
    nextRequest.current = request;
    setPaging(true);
    setPageFailed(false);
    try {
      const page = await client.listMyModerationDecisionsRaw({ cursor }, { signal: request.signal });
      const rows = await page.value();
      if (request.signal.aborted || !isApiSessionCurrent(sessionId)) return;
      setItems(current => current && [...current, ...rows]);
      setCursor(page.raw.headers.get('X-Next-Cursor') || undefined);
    } catch {
      if (!request.signal.aborted) setPageFailed(true);
    } finally {
      if (nextRequest.current === request) {
        nextRequest.current = null;
        setPaging(false);
      }
    }
  }
  const item = id ? items?.[0] : undefined;
  useMarkActivityAfterLoad(readNotificationId, Boolean(item));
  const deadline = item?.state === 'REMOVED' ? item.appealUntil.getTime() : undefined;
  useFocusEffect(useCallback(() => {
    if (deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (deadline !== undefined && deadline <= current) setNote('');
      if (deadline !== undefined && deadline > current) {
        timer = setTimeout(tick, Math.min(deadline - current, 2_147_483_647));
      }
    }
    tick();
    return () => clearTimeout(timer);
  }, [deadline]));
  const appeal = () => void perform(async () => {
    if (!id) return;
    const updated = await client.appealMyModerationDecision({ id, creatorAppealInput: { explanation: note.trim() || undefined } });
    if (visible.current && isApiSessionCurrent(sessionId)) { setItems([updated]); setNote(''); }
  });

  return <ScrollScreen keyboard accent="moderation">
    <ScreenHeader banner="moderation" title={item?.roundTitle || (id ? 'Moderation decision' : 'Moderation decisions')} back={{ onPress: () => exitScreen(router, '/settings') }} />
    {warnings.map(warning => <Notice key={warning.id} persistent
      message={`Policy warning · ${warning.issuedAt.toLocaleDateString()}\n${warning.message}`} />)}
    {failed ? <ErrorState message="Couldn’t load your moderation decisions." action={{ label: 'Try again', onPress: refresh }} />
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
        {cursor && <Button label={paging ? 'Loading…' : pageFailed ? 'Retry loading older decisions' : 'Load older decisions'}
          variant="secondary" disabled={paging} onPress={() => void loadMore()} />}
      </>
      : warnings.length ? null : <Text style={styles.detail}>You have no moderation decisions.</Text>}
    {error && <Notice message={error} />}
  </ScrollScreen>;
}
