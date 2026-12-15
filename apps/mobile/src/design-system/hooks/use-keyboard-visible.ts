import { useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';

function subscribe(onChange: () => void) {
  const show = Keyboard.addListener('keyboardDidShow', onChange);
  const hide = Keyboard.addListener('keyboardDidHide', onChange);
  return () => { show.remove(); hide.remove(); };
}

const noSubscription = () => () => {};
const hidden = () => false;
const isVisible = () => Keyboard.isVisible();

export function useKeyboardVisible(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : noSubscription, enabled ? isVisible : hidden, hidden);
}
