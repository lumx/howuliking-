export type RoundDeliveryStage = 'checking' | 'saving' | 'sending';

type DeliveryDraft = {
  assetId?: string;
  publishPending?: boolean;
};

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
