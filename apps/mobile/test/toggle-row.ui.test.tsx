import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Button, Screen, ToggleRow } from '@/design-system/ui';
import { bannerFills, bannerInk, useColors } from '@/design-system/tokens';

test.each([
  { value: false, busy: false, disabled: false, accented: false },
  { value: true, busy: false, disabled: false, accented: false },
  { value: true, busy: true, disabled: false, accented: false },
  { value: false, busy: false, disabled: false, accented: true },
  { value: true, busy: false, disabled: false, accented: true },
  { value: true, busy: false, disabled: true, accented: true },
])('switch $value with busy=$busy disabled=$disabled accent=$accented', async ({ value, busy, disabled, accented }) => {
  const onChange = jest.fn();
  const label = 'Friend activity';
  let palette: ReturnType<typeof useColors> | undefined;
  function Row() {
    palette = useColors();
    const row = <ToggleRow label={label} detail="Friend requests" value={value}
      busy={busy} disabled={disabled} onChange={onChange} />;
    return accented ? <Screen accent="haptics">{row}</Screen> : row;
  }

  await render(<Row />);
  const row = screen.getByRole('switch', { name: label, checked: value, disabled: busy || disabled, busy });
  expect(screen.getAllByRole('switch')).toHaveLength(1);
  const indicator = row.children.find(element => typeof element !== 'string'
    && element.props.accessibilityElementsHidden === true);
  if (!indicator || typeof indicator === 'string') throw new Error('Missing switch indicator');
  expect(indicator.props.pointerEvents).toBe('none');
  expect(indicator.props.importantForAccessibility).toBe('no-hide-descendants');
  const colors = palette!;
  const checked = value && !disabled;
  const track = checked ? (accented ? bannerFills.lavender.detail : colors.action)
    : disabled ? colors.inset : colors.paper;
  const thumb = checked ? (accented ? bannerInk : colors.onAction) : colors.muted;
  expect(StyleSheet.flatten(indicator.props.style)).toMatchObject({
    backgroundColor: track, alignItems: value ? 'flex-end' : 'flex-start',
  });
  const wheel = indicator.children.find(element => typeof element !== 'string'
    && StyleSheet.flatten(element.props.style)?.backgroundColor === thumb);
  expect(wheel).toBeDefined();
  await fireEvent.press(row);
  expect(onChange.mock.calls).toEqual(busy || disabled ? [] : [[!value]]);
});

test('previewing a haptic leaves the setting unchanged', async () => {
  const onChange = jest.fn();
  const preview = jest.fn();
  await render(<ToggleRow label="Vote confirmations" value={false} onChange={onChange}
    action={<Button compact label="Try" variant="ghost" onPress={preview} />} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Try' }));
  expect(preview).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('switch', { name: 'Vote confirmations' }));
  expect(onChange).toHaveBeenCalledWith(true);
});
