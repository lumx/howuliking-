import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent } from 'react-native';
import { useKeyboardVisible } from './use-keyboard-visible';

export function useFooterLayout({ minimumContentHeight = 144, scrollWithKeyboard = false } = {}) {
  const viewport = useRef<number>(undefined);
  const footer = useRef(0);
  const [tooShort, setTooShort] = useState(false);
  const keyboardVisible = useKeyboardVisible(scrollWithKeyboard);

  // Keyboard transitions change height repeatedly. Only a change of layout needs a render.
  const checkFit = useCallback(() => {
    if (viewport.current !== undefined) setTooShort(viewport.current - footer.current < minimumContentHeight);
  }, [minimumContentHeight]);
  useLayoutEffect(checkFit, [checkFit]);

  return {
    scrollFooter: keyboardVisible || tooShort,
    measureViewport: ({ nativeEvent }: LayoutChangeEvent) => {
      viewport.current = nativeEvent.layout.height;
      checkFit();
    },
    measureFooter: ({ nativeEvent }: LayoutChangeEvent) => {
      footer.current = nativeEvent.layout.height;
      checkFit();
    },
  };
}
