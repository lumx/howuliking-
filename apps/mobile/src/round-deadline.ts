const formatDeadline = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const minutesPerHour = 60;
const minutesPerDay = 24 * minutesPerHour;
const millisecondsPerMinute = 60_000;
export const defaultVotingDurationMinutes = 14 * minutesPerDay;
export const deadlinePassedMessage = 'Choose a closing date and time in the future.';

export function isVotingDurationMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= defaultVotingDurationMinutes;
}

export function deadlineIssue(value?: string, now = Date.now()) {
  return value !== undefined && !(Date.parse(value) > now) ? deadlinePassedMessage : undefined;
}

export function futureDeadlineMinute(minutesFromNow = 0, now = Date.now()) {
  const earliest = now + Math.max(1, minutesFromNow * millisecondsPerMinute);
  return new Date(Math.ceil(earliest / millisecondsPerMinute) * millisecondsPerMinute);
}

export function deadlineLabel(value?: string, votingDurationMinutes = defaultVotingDurationMinutes) {
  if (value && Number.isFinite(Date.parse(value))) return formatDeadline.format(new Date(value));

  const { days, hours, minutes } = splitVotingDuration(votingDurationMinutes);
  const duration = [
    days && `${days} ${days === 1 ? 'day' : 'days'}`,
    hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    minutes && `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
  ].filter(Boolean).join(' ');
  return `${duration} after publication`;
}

export function splitVotingDuration(totalMinutes: number) {
  return {
    days: Math.floor(totalMinutes / minutesPerDay),
    hours: Math.floor((totalMinutes % minutesPerDay) / minutesPerHour),
    minutes: totalMinutes % minutesPerHour,
  };
}

export function votingDurationFromParts(days: number, hours: number, minutes: number) {
  if (![days, hours, minutes].every(Number.isInteger)) return;
  if (days < 0 || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return;
  const total = days * minutesPerDay + hours * minutesPerHour + minutes;
  return isVotingDurationMinutes(total) ? total : undefined;
}

export function localDateTimeValue(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function parseLocalDateTime(value: string) {
  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && localDateTimeValue(date) === value) return date;
}
