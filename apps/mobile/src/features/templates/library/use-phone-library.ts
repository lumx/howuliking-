import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { isApiSessionCurrent } from '@/api';
import { loadPhoneLibrary, type PhoneTemplate } from '@/features/templates/phone-templates';

export function usePhoneLibrary({ owner, sessionId, demoMode, enabled }: {
  owner?: string;
  sessionId?: string;
  demoMode: boolean;
  enabled: boolean;
}) {
  const [local, setLocal] = useState<PhoneTemplate[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [phoneError, setPhoneError] = useState<string>();
  const [phoneLoading, setPhoneLoading] = useState(false);
  const phoneRead = useRef<AbortController>(undefined);
  const reloadPhone = useCallback(async (failureMessage = 'Couldn’t open the templates on this phone.') => {
    if (!owner || demoMode || !sessionId) return;
    phoneRead.current?.abort();
    const request = new AbortController();
    phoneRead.current = request;
    const current = () => !request.signal.aborted && isApiSessionCurrent(sessionId);
    setPhoneLoading(true);
    setPhoneError(undefined);
    try {
      const library = await loadPhoneLibrary(owner, request.signal);
      if (!current() || !library) return;
      setLocal(library.items);
      setUnreadable(library.unreadable);
    } catch {
      if (current()) setPhoneError(failureMessage);
    } finally {
      if (phoneRead.current === request) phoneRead.current = undefined;
      if (current()) setPhoneLoading(false);
    }
  }, [owner, demoMode, sessionId]);
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    void reloadPhone();
    return () => phoneRead.current?.abort();
  }, [enabled, reloadPhone]));
  return { local, setLocal, unreadable, phoneLoading, phoneError, phoneRead, reloadPhone };
}
