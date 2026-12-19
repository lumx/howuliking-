import { writeOutcomeUncertain } from '../../client-policy.ts';

export type RoundDeliveryStage = 'checking' | 'saving' | 'sending';
export type RoundDeliveryOutcome = 'rejected' | 'unknown';
export const deliveryUnconfirmed = 'We couldn’t confirm whether your round was sent.';
export const audienceChanged = 'The list of friends changed. Review who can still receive an invite.';

export function deliveryOutcome(status?: number): RoundDeliveryOutcome {
  return writeOutcomeUncertain(status) ? 'unknown' : 'rejected';
}

export function requiresAudienceReview(code?: string) {
  return code === 'AUDIENCE_CHANGED' || code === 'RECIPIENT_REQUIRED';
}

export function recipientsForRoundSend(
  draft: { friendIds: string[]; groupIds: string[]; publishPending?: boolean; publishRecipientIds?: string[] },
  audience: readonly { id: string }[] | undefined,
) {
  if (draft.publishPending) {
    return draft.publishRecipientIds ? { friendIds: draft.publishRecipientIds, groupIds: [] }
      : { friendIds: draft.friendIds, groupIds: draft.groupIds };
  }
  if (!audience?.length) return undefined;
  return { friendIds: [...new Set(audience.map((friend) => friend.id))], groupIds: [] };
}
