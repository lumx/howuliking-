import { useState } from 'react';
import { type LayoutChangeEvent } from 'react-native';
import { useKeyboardVisible } from './use-keyboard-visible';

export function useFooterLayout({ minimumContentHeight = 144, scrollWithKeyboard = false } = {}) {
  const [viewportHeight, setViewportHeight] = useState<number>();
  const [footerHeight, setFooterHeight] = useState(0);
  const keyboardVisible = useKeyboardVisible(scrollWithKeyboard);
  return {
    scrollFooter: keyboardVisible || (viewportHeight !== undefined && viewportHeight - footerHeight < minimumContentHeight),
    measureViewport: ({ nativeEvent }: LayoutChangeEvent) => setViewportHeight(nativeEvent.layout.height),
    measureFooter: ({ nativeEvent }: LayoutChangeEvent) => setFooterHeight(nativeEvent.layout.height),
  };
}
