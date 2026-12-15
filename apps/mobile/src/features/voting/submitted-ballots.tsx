import { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { GalleryBack } from '@/design-system/art';
import { ActionRow, Divider, ErrorState, Header, Notice, Screen, ScreenModal, ScrollScreen } from '@/design-system/ui';
import { IndividualRating } from '@/features/voting/round-ratings';
import { themedStyles, useColors } from '@/design-system/tokens';

export function SubmittedBallots({ round, ballots, error, onRetry, onClose }: {
  round: Pick<Round, 'title' | 'questions'>; ballots?: RoundResults['ballots']; error: string; onRetry: () => void; onClose: () => void;
}) {
  const [voterId, setVoterId] = useState<string>();
  const selected = ballots?.find(ballot => ballot.voter.id === voterId);
  const back = selected ? () => setVoterId(undefined) : onClose;
  const styles = useStyles();
  const colors = useColors();
  return <ScreenModal visible onRequestClose={back} presentationStyle="fullScreen">
    <View style={styles.fill}>
      <View collapsable={false} style={[styles.fill, selected && styles.hidden]} pointerEvents={selected ? 'none' : 'auto'}
        importantForAccessibility={selected ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={Boolean(selected)}>
        <Screen accent="ballots">
          <GalleryBack label="Back to results" onPress={onClose} />
          <Header banner="ballots" title="Submitted ballots" subtitle={round.title} />
          {error && ballots?.length ? <Notice message={error} action={{ label: 'Retry', onPress: onRetry }} /> : null}
          <FlatList data={ballots ?? []} keyExtractor={item => item.voter.id}
            ItemSeparatorComponent={Divider}
            ListEmptyComponent={error ? <ErrorState message={error} action={{ label: 'Retry', onPress: onRetry }} />
              : ballots ? <Notice tone="info" message="No submitted ballots." />
              : <ActivityIndicator color={colors.action} accessibilityLabel="Loading ballots" />}
            renderItem={({ item }) => <ActionRow icon="person-outline" label={item.voter.displayName} detail="Submitted"
              onPress={() => setVoterId(item.voter.id)} />} />
        </Screen>
      </View>
      {selected && <View style={styles.overlay} accessibilityViewIsModal>
        <ScrollScreen accent="ballots"><GalleryBack label="Back to submitted ballots" onPress={back} />
          <Header banner="ballots" title={selected.voter.displayName} subtitle={round.title + ' · Submitted ballot'} />
          <IndividualRating questions={round.questions} ballot={selected} />
        </ScrollScreen>
      </View>}
    </View>
  </ScreenModal>;
}
const useStyles = themedStyles(colors => ({
  fill: { flex: 1 },
  hidden: { opacity: 0 },
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: colors.canvas },
}));
