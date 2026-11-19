import { useCallback, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { ActivityApi, type ActivityItem } from '@howuliking/api-client';
import { createApiConfiguration } from '@/api';
import { Button, Card, Header, Screen } from '@/components/ui';
import { themedStyles, spacing, typography } from '@/theme';
import { useSession } from '@/state';

const labels = {
  FRIEND_REQUEST: 'Friend request',
  FRIEND_ACCEPTED: 'Friend request accepted',
  ROUND_INVITE: 'Round invite',
  FIRST_BALLOT: 'Your round has its first rating',
  ROUND_CLOSED: 'Voting ended',
} satisfies Record<ActivityItem['kind'], string>;

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function Activity() {
  const styles = useStyles();
  const { sessionId } = useSession();
  const [pending, setPending] = useState(true);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!sessionId) return;
    const request = new AbortController();
    const client = new ActivityApi(createApiConfiguration({ sessionId }));
    setLoading(true);
    setError(false);
    void client.listActivity({ signal: request.signal }).then((data) => {
      if (!request.signal.aborted) setItems(data);
    }).catch(() => {
      if (!request.signal.aborted) setError(true);
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [revision, sessionId]));

  return <Screen>
    <Header title="Activity" />
    <View style={styles.tabs}>
      <Button label="To do" variant={pending ? 'primary' : 'secondary'} onPress={() => setPending(true)} />
      <Button label="History" variant={pending ? 'secondary' : 'primary'} onPress={() => setPending(false)} />
    </View>
    {error ? <Text style={styles.muted}>Could not load activity. Pull down to try again.</Text> : null}
    <FlatList
      data={items.filter((item) => item.pending === pending)}
      keyExtractor={(item) => item.id}
      refreshing={loading}
      onRefresh={() => setRevision((value) => value + 1)}
      contentContainerStyle={styles.content}
      ListEmptyComponent={!loading && !error ? <Text style={styles.muted}>{pending ? 'You’re all caught up.' : 'No recent activity.'}</Text> : undefined}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" onPress={() => {
          if (item.kind === 'FRIEND_REQUEST' || item.kind === 'FRIEND_ACCEPTED') router.push('/friends');
          else router.push({ pathname: '/r/[id]', params: { id: item.entityId } });
        }}>
          <Card>
            <Text style={styles.label}>{labels[item.kind]}</Text>
            {item.label ? <Text style={styles.context}>{item.label}</Text> : null}
            <Text style={styles.muted}>{dateTime.format(item.createdAt)}</Text>
          </Card>
        </Pressable>
      )}
    />
  </Screen>;
}

const useStyles = themedStyles((colors) => ({
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  content: { paddingBottom: 70, flexGrow: 1 },
  label: { ...typography.body, color: colors.ink, fontWeight: '800' },
  context: { ...typography.body, color: colors.ink },
  muted: { ...typography.caption, color: colors.muted, marginTop: spacing.xs },
}));
