import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deadlineIssue, deadlineLabel, deadlinePassedMessage, defaultVotingDurationMinutes, formatVotingDeadline, futureDeadlineMinute, isVotingDurationMinutes,
  localDateTimeValue, parseLocalDateTime, splitVotingDuration, votingDurationFromParts, votingTimeLeft,
} from '../src/features/rounds/round-deadline.ts';

test('voting timers preserve minute precision and the 14-day default', () => {
  assert.equal(defaultVotingDurationMinutes, 20160);
  assert.equal(deadlineLabel(), '14 days after publication');
  assert.equal(deadlineLabel(undefined, 1), '1 minute after publication');
  assert.equal(deadlineLabel(undefined, 90), '1 hour 30 minutes after publication');
  assert.deepEqual(splitVotingDuration(1501), { days: 1, hours: 1, minutes: 1 });
  assert.equal(votingDurationFromParts(1, 1, 1), 1501);
});

test('timer values from drafts and custom inputs must be valid whole-minute durations', () => {
  assert.equal(isVotingDurationMinutes(1), true);
  assert.equal(isVotingDurationMinutes(20160), true);
  for (const invalid of [undefined, '90', 0, 0.5, 20161, NaN]) assert.equal(isVotingDurationMinutes(invalid), false);
  assert.equal(votingDurationFromParts(14, 0, 0), 20160);
  for (const invalid of [[0, 0, 0], [1, 24, 0], [0, 0, 60], [14, 0, 1], [0, 0.5, 0], [-1, 0, 0]]) {
    assert.equal(votingDurationFromParts(...invalid), undefined);
  }
});

test('the browser picker round-trips local date and time and rejects normalized dates', () => {
  const date = new Date(2030, 0, 27, 8, 17);
  assert.equal(localDateTimeValue(date), '2030-01-27T08:17');
  assert.equal(parseLocalDateTime('2030-01-27T08:17')?.toISOString(), date.toISOString());
  assert.equal(parseLocalDateTime('2030-02-31T08:15'), undefined);
  assert.equal(parseLocalDateTime('2030-01-27'), undefined);
  assert.equal(deadlineIssue(date.toISOString(), date.getTime()), deadlinePassedMessage);
  assert.equal(deadlineIssue(date.toISOString(), date.getTime() - 1), undefined);
});

test('closing-time shortcuts round up to a future minute, including across midnight', () => {
  const now = new Date('2030-01-27T23:57:30Z').getTime();
  assert.equal(futureDeadlineMinute(0, now).toISOString(), '2030-01-27T23:58:00.000Z');
  for (const [minutes, expected] of [[5, '00:03'], [10, '00:08'], [15, '00:13']]) {
    assert.equal(futureDeadlineMinute(minutes, now).toISOString(), `2030-01-28T${expected}:00.000Z`);
  }
  const wholeMinute = new Date('2030-01-27T09:30:00Z').getTime();
  assert.equal(futureDeadlineMinute(0, wholeMinute).toISOString(), '2030-01-27T09:31:00.000Z');
  assert.equal(futureDeadlineMinute(5, wholeMinute).toISOString(), '2030-01-27T09:35:00.000Z');
});

test('composer and invitations distinguish deadlines on the same weekday', () => {
  const first = new Date(2030, 0, 7, 18);
  const followingWeek = new Date(2030, 0, 14, 18);
  assert.equal(first.getDay(), followingWeek.getDay());
  assert.notEqual(formatVotingDeadline(first), formatVotingDeadline(followingWeek));
  assert.equal(deadlineLabel(followingWeek.toISOString()), formatVotingDeadline(followingWeek));
});

test('hosted rounds show compact time left and full spoken units until the deadline', () => {
  const deadline = new Date('2030-01-27T23:57:30Z');
  const time = deadline.getTime();
  assert.deepEqual(votingTimeLeft(deadline, time - 25 * 60 * 60_000), {
    text: '1d 1h left', spoken: '1 day 1 hour left to vote',
  });
  assert.deepEqual(votingTimeLeft(deadline, time - 90 * 60_000), {
    text: '1h 30m left', spoken: '1 hour 30 minutes left to vote',
  });
  assert.equal(votingTimeLeft(deadline, time - 60_000)?.text, '1m left');
  assert.equal(votingTimeLeft(deadline, time - 1)?.text, '<1m left');
  assert.equal(votingTimeLeft(deadline, time), undefined);
  assert.equal(votingTimeLeft(deadline, time + 1), undefined);
  assert.equal(votingTimeLeft(new Date(NaN), time), undefined);
});
