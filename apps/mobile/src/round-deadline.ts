const formatDeadline = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export const deadlinePassedMessage = 'Choose a closing date and time in the future.';

export function deadlineIssue(value?: string, now = Date.now()) {
  return value !== undefined && !(Date.parse(value) > now) ? deadlinePassedMessage : undefined;
}

export function deadlineLabel(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? formatDeadline.format(new Date(value)) : '14 days after publication';
}
