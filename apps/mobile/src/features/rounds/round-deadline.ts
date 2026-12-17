const formatDeadline = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const minutesPerHour = 60;
const minutesPerDay = 24 * minutesPerHour;
const millisecondsPerMinute = 60_000;
export const defaultVotingDurationMinutes = minutesPerHour;
const maxVotingDurationMinutes = 14 * minutesPerDay;
export const deadlinePassedMessage = 'Choose a closing date and time in the future.';

export function isVotingDurationMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxVotingDurationMinutes;
}

export function deadlineIssue(value?: string, now = Date.now()) {
  return value !== undefined && !(Date.parse(value) > now) ? deadlinePassedMessage : undefined;
}

export function futureDeadlineMinute(minutesFromNow = 0, now = Date.now()) {
  const earliest = now + Math.max(1, minutesFromNow * millisecondsPerMinute);
  return new Date(Math.ceil(earliest / millisecondsPerMinute) * millisecondsPerMinute);
}

export function deadlineLabel(value?: string, votingDurationMinutes = defaultVotingDurationMinutes) {
  if (value && Number.isFinite(Date.parse(value))) return formatVotingDeadline(new Date(value));

  return `${durationLabel(votingDurationMinutes)} after publication`;
}

export function durationLabel(votingDurationMinutes = defaultVotingDurationMinutes) {
  const { days, hours, minutes } = splitVotingDuration(votingDurationMinutes);
  return [
    days && `${days} ${days === 1 ? 'day' : 'days'}`,
    hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    minutes && `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
  ].filter(Boolean).join(' ');
}

export function formatVotingDeadline(date: Date) {
  return formatDeadline.format(date);
}

export function votingTimeLeft(closesAt: Date, now: number) {
  const remaining = closesAt.getTime() - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return;
  if (remaining < millisecondsPerMinute) return { text: '<1m left', spoken: 'Less than a minute left to vote' };

  const { days, hours, minutes } = splitVotingDuration(Math.floor(remaining / millisecondsPerMinute));
  const parts: [number, string, string][] = days ? [[days, 'd', 'day'], [hours, 'h', 'hour']]
    : [[hours, 'h', 'hour'], [minutes, 'm', 'minute']];
  const units = parts.filter(([value]) => value > 0);
  return {
    text: `${units.map(([value, short]) => `${value}${short}`).join(' ')} left`,
    spoken: `${units.map(([value, , unit]) => `${value} ${unit}${value === 1 ? '' : 's'}`).join(' ')} left to vote`,
  };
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
