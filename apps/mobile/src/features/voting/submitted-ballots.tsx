import { useState } from 'react';
import { ActivityIndicator, FlatList } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { GalleryBack } from '@/design-system/art';
import { ActionRow, Divider, ErrorState, Header, Notice, Screen, ScreenModal } from '@/design-system/ui';
import { IndividualRating } from '@/features/voting/round-ratings';
import { useColors } from '@/design-system/tokens';

export function SubmittedBallots({ round, ballots, error, onRetry, onClose }: {
  round: Pick<Round, 'title' | 'questions'>; ballots?: RoundResults['ballots']; error: string; onRetry: () => void; onClose: () => void;
}) {
  const [voterId, setVoterId] = useState<string>();
  const colors = useColors();
  return <ScreenModal visible onRequestClose={onClose} presentationStyle="fullScreen">
    <Screen accent="ballots">
      <GalleryBack label="Back to results" onPress={onClose} />
      <FlatList data={ballots ?? []} extraData={voterId} keyExtractor={item => item.voter.id}
        ListHeaderComponent={<>
          <Header banner="ballots" title="Friends’ ratings" subtitle={round.title} />
          {error && ballots?.length ? <Notice message={error} action={{ label: 'Retry', onPress: onRetry }} /> : null}
        </>}
        ItemSeparatorComponent={Divider}
        ListEmptyComponent={error ? <ErrorState message={error} action={{ label: 'Retry', onPress: onRetry }} />
          : ballots ? <Notice tone="info" message="No ratings submitted." />
          : <ActivityIndicator color={colors.action} accessibilityLabel="Loading ratings" />}
        renderItem={({ item }) => {
          const expanded = item.voter.id === voterId;
          return <>
            <ActionRow icon="person-outline" label={item.voter.displayName} expanded={expanded}
              onPress={() => setVoterId(expanded ? undefined : item.voter.id)} />
            {expanded && <IndividualRating questions={round.questions} ballot={item} />}
          </>;
        }} />
    </Screen>
  </ScreenModal>;
}
