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

type DeliveryDraft = {
  assetId?: string;
  publishPending?: boolean;
};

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

export async function sendRoundDraft<Round>(
  draft: DeliveryDraft,
  actions: {
    checkDelivery: () => Promise<Round | undefined>;
    save: (draft: DeliveryDraft) => Promise<void>;
    publish: (assetId: string) => Promise<Round>;
    setStage: (stage: RoundDeliveryStage) => void;
  },
): Promise<{ round: Round; recovered: boolean }> {
  if (draft.publishPending) {
    actions.setStage('checking');
    const existing = await actions.checkDelivery();
    if (existing) return { round: existing, recovered: true };
  }

  const { assetId } = draft;
  if (!assetId) throw new Error('A prepared photo is required.');
  actions.setStage('saving');
  await actions.save({ assetId, publishPending: true });
  actions.setStage('sending');
  const round = await actions.publish(assetId);
  return { round, recovered: Boolean(draft.publishPending) };
}
