export type RoundDeliveryStage = 'checking' | 'saving' | 'uploading' | 'sending';

type DeliveryDraft = {
  assetId?: string;
  photoUploadKey?: string;
  publishPending?: boolean;
};

export async function sendRoundDraft<Round>(
  draft: DeliveryDraft,
  actions: {
    checkDelivery: () => Promise<Round | undefined>;
    save: (draft: DeliveryDraft) => Promise<void>;
    upload: (key: string) => Promise<string>;
    publish: (assetId: string) => Promise<Round>;
    newUploadKey: () => string;
    setStage: (stage: RoundDeliveryStage) => void;
  },
): Promise<{ round: Round; recovered: boolean }> {
  if (draft.publishPending) {
    actions.setStage('checking');
    const existing = await actions.checkDelivery();
    if (existing) return { round: existing, recovered: true };
  }

  let { assetId, photoUploadKey } = draft;
  if (!assetId) {
    actions.setStage('saving');
    photoUploadKey ??= actions.newUploadKey();
    await actions.save({ assetId, photoUploadKey });
    actions.setStage('uploading');
    assetId = await actions.upload(photoUploadKey);
  }

  actions.setStage('saving');
  await actions.save({ assetId, photoUploadKey, publishPending: true });
  actions.setStage('sending');
  const round = await actions.publish(assetId);
  return { round, recovered: Boolean(draft.publishPending) };
}
