import { Text, View } from 'react-native';
import { ActionFooter, Button, FieldError, KeyboardLayout, Notice, Screen, ScreenHeader } from '@/design-system/ui';
import { AudienceCount, RecipientPicker } from '@/features/rounds/recipient-picker';
import type { RoundDraft } from '@/features/rounds/round-draft';
import { testIds } from '@/test-ids';
import { DraftPhotoPreview } from './moment';
import type { ComposerState } from './use-round-composer';
import type { DraftReview } from './draft-review';
import type { roundActions } from './round-actions';
import { useStyles } from './styles';

export function AudienceScreen({ draft, state, review, validateMoment, publish }: {
  draft: RoundDraft; state: ComposerState; review: DraftReview;
} & Pick<ReturnType<typeof roundActions>, 'validateMoment' | 'publish'>) {
  const styles = useStyles();
  const { audienceFooterLayout, audience, audienceState, audienceIssue, showAudienceError, setShowAudienceError,
    setChoosingAudience, remaining, templateUnresolved, closeAudience, checkAudience, update } = state;
  const { title, friendIds, groupIds, step, displayedThumb, busy, hasRecipients } = review;
  const { scrollFooter, measureViewport, measureFooter } = audienceFooterLayout;
  const actions = (
    <View onLayout={measureFooter} style={styles.measuredFooter}>
      <ActionFooter pinned>
        {audience ? <AudienceCount count={audience.length} remaining={remaining} /> : audienceState === 'checking'
          ? <Text accessibilityLiveRegion="polite" style={styles.caption}>Checking audience…</Text> : null}
        {showAudienceError && !audienceIssue && !hasRecipients && <FieldError message="Choose at least one friend." />}
        <Button label={draft.publishPending ? 'Back to delivery' : audience?.length
          ? `Send to ${audience.length} ${audience.length === 1 ? 'friend' : 'friends'}` : 'Send round'} testID={testIds.draft.send}
          disabled={busy || (!draft.publishPending && (audienceState === 'checking' || Boolean(audienceIssue) || templateUnresolved || draft.textRejected))}
          onPress={() => {
            if (!draft.publishPending) {
              if (audienceIssue || !hasRecipients) { setShowAudienceError(true); return; }
              if (!validateMoment()) { setChoosingAudience(false); return; }
            }
            setChoosingAudience(false);
            if (!draft.publishPending) {
              if (step === 'moment') update({ step: 'send' });
              void publish(true);
            }
          }} />
      </ActionFooter>
    </View>
  );
  return <Screen accent="audience">
    <KeyboardLayout>
      <View style={styles.audienceLayout} onLayout={measureViewport}>
        <RecipientPicker expanded audience={draft.publishPending ? undefined : audience} friendIds={friendIds} groupIds={groupIds} disabled={busy || draft.publishPending}
          intro={<>
            <ScreenHeader banner="audience" title={draft.audienceReviewRequired ? 'Review audience' : 'Send to'}
              back={{ onPress: closeAudience }} />
            <View style={[styles.photoChoice, styles.audiencePhoto]}>
              {displayedThumb && <DraftPhotoPreview photo={displayedThumb} compact label="Selected round photo" />}
              <Text style={styles.audienceTitle}>{title}</Text>
            </View>
          </>}
          header={<>
            {audienceIssue && <Notice message={audienceIssue}
              action={audienceState === 'failed' ? { label: 'Check audience', onPress: checkAudience } : undefined} />}
            {draft.audienceReviewRequired && audience ? <>
              {audience.length ? <Text accessibilityRole="header" style={styles.audienceHeading}>Friends who can receive invites</Text>
                : <Text style={styles.note}>Choose at least one friend who can still receive invites.</Text>}
              {audience.map((friend) => <Text key={friend.id} style={styles.note}>{friend.displayName} · @{friend.username}</Text>)}
            </> : null}
          </>}
          footer={scrollFooter ? actions : undefined}
          setFriendIds={value => update({ friendIds: value })} setGroupIds={value => update({ groupIds: value })} />
        {scrollFooter ? null : actions}
      </View>
    </KeyboardLayout>
  </Screen>;
}
