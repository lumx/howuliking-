import { useCallback, useRef } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';
import { isApiSessionCurrent } from '@/api';
import { useSession } from '@/state';

// Capture the scope before asynchronous work or before showing a confirmation.
export function useFocusedActionScope(key?: string, enter?: () => void | (() => void)) {
  const navigation = useNavigation();
  const { demoMode, sessionId } = useSession();
  const identity = JSON.stringify([demoMode, sessionId, key]);
  const active = useRef<{ identity: string; controller: AbortController }>(undefined);
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    active.current = { identity, controller };
    const exit = enter?.();
    return () => { controller.abort(); exit?.(); };
  }, [enter, identity]));
  const capture = useCallback(() => {
    const scope = active.current;
    return () => Boolean(scope?.identity === identity && !scope.controller.signal.aborted && navigation.isFocused()
      && (demoMode || (sessionId && isApiSessionCurrent(sessionId))));
  }, [demoMode, identity, navigation, sessionId]);
  const invalidate = useCallback(() => active.current?.controller.abort(), []);
  return { capture, invalidate };
}
