import AsyncStorage from '@react-native-async-storage/async-storage';
import { pendingInvites } from '@/features/rounds/pending-invites';
import { type Score } from '@howuliking/api-client';
import { type DemoRoundEntry } from '@/demo-data';

export const invitations = pendingInvites(AsyncStorage);
export const unknownSubmission = 'We couldn’t confirm whether your ratings were saved.';
export type Confirmation = {
  label: string; message: string; variant?: 'primary'; action: () => Promise<unknown>; reminder?: boolean;
};

export type RoundDetailProps = {
  id: string; pushInvite?: string; sessionId?: string; accountId: string; readNotificationId?: string; fromNotification: boolean; returnPath: string;
  demo?: { entry: DemoRoundEntry; vote: (scores: Score[]) => Promise<void> };
};
