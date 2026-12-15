import { expect, jest, test } from '@jest/globals';
import { fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { RoundDeadlineField } from '@/features/rounds/round-deadline-field';

test('the default timer can be kept without saving an invalid zero duration', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });
  await fireEvent.press(screen.getByRole('button', { name: 'Voting closes, 14 days after publication' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Keep 14 days' }));
  expect(screen.queryByLabelText('Minutes')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test('timer shortcuts start at zero on a new draft and add up across repeated taps', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: 'Voting closes, 14 days after publication' }));
  expect(screen.getByLabelText('Minutes').props.value).toBe('0');
  expect(screen.queryByText('14 days')).toBeNull();

  for (const amount of ['5 min', '5 min', '15 min', '1 hour', '3 hours']) {
    await fireEvent.press(screen.getByRole('button', { name: `Add ${amount}` }));
  }
  expect(screen.getByLabelText('Hours').props.value).toBe('4');
  expect(screen.getByLabelText('Minutes').props.value).toBe('25');
  expect(onChange).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Set timer · 4h 25m' }));
  expect(onChange).toHaveBeenCalledWith(undefined, 265);
});

test('timer shortcuts add to a saved timer and roll minutes into hours', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField durationMinutes={59} onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: 'Voting closes, 59 minutes after publication' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Add 5 min' }));
  expect(screen.getByLabelText('Hours').props.value).toBe('1');
  expect(screen.getByLabelText('Minutes').props.value).toBe('4');

  await fireEvent.press(screen.getByRole('button', { name: 'Set timer · 1h 4m' }));
  expect(onChange).toHaveBeenCalledWith(undefined, 64);
});

test('an addition past the timer limit leaves the editable duration intact', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField durationMinutes={20156} onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: /^Voting closes,/ }));
  await fireEvent.press(screen.getByRole('button', { name: 'Add 5 min' }));
  expect(screen.getByText(/^Choose a timer from 1 minute to 14 days/)).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: /^Set timer · / }));
  expect(onChange).toHaveBeenCalledWith(undefined, 20156);
});

test.each([
  ['15 min', '2030-01-28T00:13:00.000Z'],
  ['1 hour', '2030-01-28T00:58:00.000Z'],
  ['1 day', '2030-01-28T23:58:00.000Z'],
  ['7 days', '2030-02-03T23:58:00.000Z'],
])('the Date and time shortcut for %s sets a deadline from now', async (amount, expected) => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2030-01-27T23:57:30Z'));

  await fireEvent.press(screen.getByRole('button', { name: /^Voting closes,/ }));
  await fireEvent.press(screen.getByRole('tab', { name: 'Date and time' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Set closing time 7 days from now' }));
  await fireEvent.press(screen.getByRole('button', { name: `Set closing time ${amount} from now` }));
  await fireEvent.press(screen.getByRole('button', { name: /^Set closing time · / }));
  expect(onChange).toHaveBeenCalledWith(expected);
});
