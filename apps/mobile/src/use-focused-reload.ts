import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';

export function useFocusedReload(start: () => void | (() => void)) {
  const reload = useRef<() => void>(undefined);
  useFocusEffect(useCallback(() => {
    let stop = start();
    reload.current = () => {
      stop?.();
      stop = start();
    };
    return () => {
      reload.current = undefined;
      stop?.();
    };
  }, [start]));
  return useCallback(() => reload.current?.(), []);
}
