import { Linking, Text, View } from 'react-native';
import { ActionFooter, Button, Notice, ScreenHeader, ScrollScreen } from '@/design-system/ui';
import { exitScreen } from '@/features/navigation/done-button';
import { apiBaseUrl } from '@/api';
import { requiresAudienceReview } from '@/features/rounds/round-delivery';
import { testIds } from '@/test-ids';
import { useRouter } from 'expo-router';
import { type useRoundUpload, roundPhotoProgress } from '@/round-upload';
import { useStyles } from './styles';
import { MomentPreview } from './moment';
import type { RoundDraft } from '@/features/rounds/round-draft';
import type { ComponentProps } from 'react';

export function PendingSend({ draft, image, background, error, onError, finishBackgroundDraft }: {
  draft: RoundDraft;
  background: ReturnType<typeof useRoundUpload>;
  image: ComponentProps<typeof MomentPreview>['image'];
  error?: string;
  onError: (message: string) => void;
  finishBackgroundDraft: () => Promise<void>;
}) {
  const styles = useStyles();
  const router = useRouter();
  const { title, questions } = draft;
  const progress = background.progress;
  const reviewRequired = requiresAudienceReview(progress?.code);
  const replayRequired = progress?.code === 'IDEMPOTENCY_MISMATCH';
  const photoProgress = roundPhotoProgress(progress);
  return (
    <ScrollScreen accent="newRound">
      <ScreenHeader title={title || 'Sending round'} back={{ onPress: () => exitScreen(router) }} />
      <MomentPreview title={title} image={image} questions={questions} closesAt={draft.closesAt}
        votingDurationMinutes={draft.votingDurationMinutes} sendProgress={photoProgress} />
      <View style={styles.sendActions}>
        <ActionFooter>
          {progress?.error ? <Notice persistent tone={progress.outcome === 'unknown' ? 'info' : 'error'} message={progress.error}
            action={progress.code === 'PHOTO_FLAGGED' || progress.code === 'TEXT_FLAGGED' ? {
              label: 'Contact support', onPress: () => { void Linking.openURL(apiBaseUrl + '/support').catch(() => {
                onError('Couldn’t open support. Visit ' + apiBaseUrl + '/support.');
              }); },
            } : undefined} /> : null}
          {!photoProgress && progress?.message ? <Text accessibilityLiveRegion="polite" style={styles.note}>{progress.message}</Text> : null}
          {error ? <Notice tone="error" message={error} /> : null}
          {progress?.error && !progress.terminal && !progress.retryScheduled
            ? <Button label={progress.cancelling ? 'Check cancellation' : progress.recovery === 'resume-upload' ? 'Resume upload'
                : progress.recovery === 'prepare' ? 'Try again' : 'Check delivery'}
                testID={testIds.draft.send} onPress={background.retry} /> : null}
          {!progress?.cancelling && <Button label={reviewRequired ? 'Review friends' : replayRequired ? 'Check delivery'
            : progress?.code === 'ROUND_DEADLINE_PASSED' ? 'Edit closing time'
            : progress?.terminal ? 'Return to draft' : 'Cancel send'}
            variant="secondary" onPress={finishBackgroundDraft} />}
          {!progress?.terminal && !progress?.cancelling ? <Text style={styles.note}>{progress?.photoStage === 'checking'
            ? 'Your round will send automatically if the checks pass. You can leave this screen.'
            : 'You can leave this screen while your round sends.'}</Text> : null}
        </ActionFooter>
      </View>
    </ScrollScreen>
  );
}
