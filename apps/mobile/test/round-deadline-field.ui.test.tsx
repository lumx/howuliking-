import { expect, jest, test } from '@jest/globals';
import { fireEvent } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { RoundDeadlineField } from '@/features/rounds/round-deadline-field';

// These tests exercise preset and custom timers without opening a native picker.
jest.mock('@react-native-community/datetimepicker', () => ({
  __esModule: true, default: () => null, DateTimePickerAndroid: { open: jest.fn() },
}));

test('the default timer can be kept without saving an invalid zero duration', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });
  await fireEvent.press(screen.getByRole('button', { name: 'Voting deadline, 1 hour after publication' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save timer · 1h' }));
  expect(screen.queryByLabelText('Minutes')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

test('custom timer fields edit the default duration before saving', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: 'Voting deadline, 1 hour after publication' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Custom timer' }));
  expect(screen.getByLabelText('Minutes').props.value).toBe('0');
  expect(screen.queryByText('14 days')).toBeNull();

  await fireEvent.changeText(screen.getByLabelText('Hours'), '5');
  await fireEvent.changeText(screen.getByLabelText('Minutes'), '25');
  expect(screen.getByLabelText('Hours').props.value).toBe('5');
  expect(screen.getByLabelText('Minutes').props.value).toBe('25');
  expect(onChange).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Save timer · 5h 25m' }));
  expect(onChange).toHaveBeenCalledWith(undefined, 325);
});

test('a saved custom timer opens with editable hours and minutes', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField durationMinutes={59} onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: 'Voting deadline, 59 minutes after publication' }));
  expect(screen.getByLabelText('Minutes').props.value).toBe('59');
  await fireEvent.changeText(screen.getByLabelText('Hours'), '1');
  await fireEvent.changeText(screen.getByLabelText('Minutes'), '4');
  expect(screen.getByLabelText('Hours').props.value).toBe('1');
  expect(screen.getByLabelText('Minutes').props.value).toBe('4');

  await fireEvent.press(screen.getByRole('button', { name: 'Save timer · 1h 4m' }));
  expect(onChange).toHaveBeenCalledWith(undefined, 64);
});

test('an invalid timer stays editable until corrected', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField durationMinutes={20156} onChange={onChange} /> });

  await fireEvent.press(screen.getByRole('button', { name: /^Voting deadline,/ }));
  await fireEvent.changeText(screen.getByLabelText('Days'), '14');
  await fireEvent.press(screen.getByRole('button', { name: 'Save timer' }));
  expect(screen.getByText(/^Choose 1 minute to 14 days/)).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Days'), '13');
  await fireEvent.press(screen.getByRole('button', { name: /^Save timer · / }));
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

  await fireEvent.press(screen.getByRole('button', { name: /^Voting deadline,/ }));
  await fireEvent.press(screen.getByRole('tab', { name: 'Date and time' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Set closing time 7 days from now' }));
  await fireEvent.press(screen.getByRole('button', { name: `Set closing time ${amount} from now` }));
  await fireEvent.press(screen.getByRole('button', { name: 'Set closing time' }));
  expect(onChange).toHaveBeenCalledWith(expected);
});

test('adding five minutes extends the default hour', async () => {
  const onChange = jest.fn();
  await renderRouter({ index: () => <RoundDeadlineField onChange={onChange} /> });
  await fireEvent.press(screen.getByRole('button', { name: /^Voting deadline,/ }));
  expect(screen.queryByLabelText('Hours')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Custom timer' }));
  expect(screen.getByLabelText('Hours').props.value).toBe('1');
  await fireEvent.changeText(screen.getByLabelText('Minutes'), '5');
  await fireEvent.press(screen.getByRole('button', { name: 'Save timer · 1h 5m' }));
  expect(onChange).toHaveBeenCalledWith(undefined, 65);
});
