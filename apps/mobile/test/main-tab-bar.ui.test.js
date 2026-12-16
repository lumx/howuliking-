import { fireEvent, render } from '@testing-library/react-native';
import { createElement } from 'react';

jest.mock('@/design-system/ui', () => ({ GalleryIcon: () => null }));
const { DestinationBar } = require('../src/features/navigation/main-tab-bar');

test('the tab bar updates selection and routes presses through the current handler', async () => {
  const first = jest.fn();
  const latest = jest.fn();
  const bar = (active, onPress) => createElement(DestinationBar, { active, onPress });
  const view = await render(bar('index', first));
  expect(view.getByTestId('tab-home')).toBeSelected();
  await view.rerender(bar('profile', latest));
  expect(view.getByTestId('tab-profile')).toBeSelected();
  expect(view.getByTestId('tab-home')).not.toBeSelected();
  await fireEvent.press(view.getByTestId('tab-new-round'));
  expect(latest).toHaveBeenCalledWith('newRound');
  expect(first).not.toHaveBeenCalled();
});
