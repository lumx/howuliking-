import { FeedbackMessage, useNoticeAnnouncement } from './feedback';

export function FieldError({ message }: { message: string }) {
  useNoticeAnnouncement(message, false);
  return <FeedbackMessage message={message} tone="error" variant="field" />;
}
