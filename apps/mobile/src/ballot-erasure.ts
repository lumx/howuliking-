import { requireNativeModule } from 'expo';

type BallotStorage = {
  eraseAccountBallots(accountId: string): Promise<void>;
};

const native = requireNativeModule<BallotStorage>('HowULikingBallotStorage');

export function eraseAccountBallots(accountId: string): Promise<void> {
  return native.eraseAccountBallots(accountId);
}
