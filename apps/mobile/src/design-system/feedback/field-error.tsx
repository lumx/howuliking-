import { FeedbackMessage, useNoticeAnnouncement } from './feedback';

export function FieldError({ message, announce = true }: { message: string; announce?: boolean }) {
  useNoticeAnnouncement(announce ? message : '', false);
  return <FeedbackMessage message={message} tone="error" variant="field" announce={announce} />;
}
