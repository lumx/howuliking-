import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text } from 'react-native';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CreatorModerationApi, type CreatorDecision, type CreatorWarning } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { ActionRow } from '@/components/action-row';
import { Button, ErrorState, Notice, RowGroup, ScreenHeader, ScrollScreen, TextField } from '@/components/ui';
import { exitScreen } from '@/components/done-button';
import { useMarkActivityAfterLoad } from '@/activity-read';
import { moderationReturnPath } from '@/auth-return';
import { useSession } from '@/state';
import { useFocusedReload } from '@/use-focused-reload';
import { useSettingsAction, useSettingsStyles } from '@/settings-action';

const surfaces = { ROUND: 'Round', AVATAR: 'Profile photo', PHOTO: 'Round photo', TEMPLATE: 'Shared template' };
const states = { REMOVED: 'Removed', PENDING: 'Appeal awaiting review', UPHELD: 'Removal upheld', OVERTURNED: 'Removal overturned' };

export default function ModerationDecisions() {
  const { sessionId, loading } = useSession();
  const { id, readNotificationId } = useLocalSearchParams<{ id?: string; readNotificationId?: string }>();
  if (loading) return <ActivityIndicator />;
  if (!sessionId) return <Redirect href={{ pathname: '/(auth)/sign-in',
    params: { redirect: moderationReturnPath(id, readNotificationId) } }} />;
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
  const [now, setNow] = useState(Date.now);
  const [note, setNote] = useState('');
  const { busy, error, perform } = useSettingsAction();
  const refresh = useFocusedReload(useCallback(() => {
    let request = new AbortController();
    function load() {
      visible.current = true;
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
      const read = id ? client.getMyModerationDecision({ id }, { signal }).then(item => [item])
        : client.listMyModerationDecisions({ signal });
      void read.then(rows => {
        if (!signal.aborted && isApiSessionCurrent(sessionId)) setItems(rows);
      }).catch(() => { if (!signal.aborted) setFailed(true); });
    }
    load();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') load();
      else { visible.current = false; request.abort(); setWarnings([]); setItems(undefined); setNote(''); }
    });
    return () => { visible.current = false; request.abort(); listener.remove(); };
  }, [client, id, sessionId]));
  const item = id ? items?.[0] : undefined;
  useMarkActivityAfterLoad(readNotificationId, Boolean(item));
  const deadline = item?.state === 'REMOVED' ? item.appealUntil.getTime() : undefined;
  useFocusEffect(useCallback(() => {
    if (deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const current = Date.now();
      setNow(current);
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
    {warnings.map(warning => <Notice key={warning.id}
      message={`Policy warning · ${warning.issuedAt.toLocaleDateString()}\n${warning.message}`} />)}
    {failed ? <ErrorState message="Couldn’t load your moderation decisions." action={{ label: 'Try again', onPress: refresh }} />
      : !items ? <ActivityIndicator /> : item ? <>
        <Text style={styles.name}>{surfaces[item.surface]} · {states[item.state]}</Text>
        <Text style={styles.detail}>{item.decidedAt.toLocaleDateString()} · {item.reason}</Text>
        {item.state === 'OVERTURNED' && item.roundId && <Button label="Open round"
          onPress={() => router.push({ pathname: '/round/[id]', params: { id: item.roundId! } })} />}
        {item.resolution && <Text style={styles.detail}>{item.resolution}</Text>}
        {item.state === 'REMOVED' && (item.appealUntil.getTime() > now ? <>
          <Text style={styles.detail}>Request a human review by {item.appealUntil.toLocaleDateString()}.</Text>
          <TextField label="Explanation (optional)" multiline maxLength={1000} value={note} onChangeText={setNote} />
          <Button label="Request review" disabled={busy} onPress={appeal} />
        </> : <Text style={styles.detail}>The appeal window has ended.</Text>)}
      </> : items.length ? <RowGroup>{items.map(row => <ActionRow key={row.id}
        label={row.roundTitle || surfaces[row.surface]}
        detail={[row.roundTitle && surfaces[row.surface], states[row.state], row.decidedAt.toLocaleDateString()].filter(Boolean).join(' · ')}
        onPress={() => router.push({ pathname: '/moderation-decisions', params: { id: row.id } })} />)}</RowGroup>
      : warnings.length ? null : <Text style={styles.detail}>You have no moderation decisions.</Text>}
    {error && <Notice message={error} />}
  </ScrollScreen>;
}
