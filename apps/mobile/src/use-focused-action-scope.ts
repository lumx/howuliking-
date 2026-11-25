import { useCallback, useRef } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';
import { isApiSessionCurrent } from '@/api';
import { useSession } from '@/state';

// Capture the scope before asynchronous work or before showing a native confirmation.
export function useFocusedActionScope(key?: string) {
  const navigation = useNavigation();
  const { demoMode, sessionId } = useSession();
  const active = useRef<AbortController>(undefined);
  useFocusEffect(useCallback(() => {
    const scope = new AbortController();
    active.current = scope;
    return () => scope.abort();
  }, [demoMode, key, sessionId]));
  const capture = useCallback(() => {
    const scope = active.current;
    return () => Boolean(scope && !scope.signal.aborted && navigation.isFocused()
      && (demoMode || (sessionId && isApiSessionCurrent(sessionId))));
  }, [demoMode, navigation, sessionId]);
  const invalidate = useCallback(() => active.current?.abort(), []);
  return { capture, invalidate };
}
