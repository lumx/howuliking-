import { useCallback, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { GroupSummary } from '@howuliking/api-client';
import { useDirectory } from '@/use-directory';
import { pendingGroupAttempts, type GroupAttempt } from '@/group-attempt';
import { useSession } from '@/state';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { useFocusedReload } from '@/use-focused-reload';

export function useGroups() {
  const { demoMode, sessionAccountId } = useSession();
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [pendingAttempt, setPendingAttempt] = useState<GroupAttempt>();
  const [pendingError, setPendingError] = useState('');
  const [notice, setNotice] = useState('');
  const [checkingAttempt, setCheckingAttempt] = useState(!demoMode && Boolean(sessionAccountId));
  const pendingReadGeneration = useRef(0);
  const startingNow = useRef(false);
  const [starting, setStarting] = useState(false);
  const [newEditorId, setNewEditorId] = useState(0);
  const [editing, setEditing] = useState<GroupSummary | 'new' | { pending: GroupAttempt }>();
  const attempt = typeof editing === 'object' && 'pending' in editing ? editing.pending : undefined;
  const group = typeof editing === 'object' && !('pending' in editing) ? editing : undefined;
  const editorKey = group?.id ?? attempt?.key ?? `new-${newEditorId}`;
  const { capture } = useFocusedActionScope(editing ? `edit:${editorKey}` : selected);
  const page = useDirectory('groups', search, !editing && !selected);

  useFocusEffect(useCallback(() => {
    startingNow.current = false;
    setStarting(false);
  }, []));

  const retryPending = useFocusedReload(useCallback(() => {
    if (demoMode || !sessionAccountId || editing || selected) return;
    let active = true;
    const generation = pendingReadGeneration.current;
    setCheckingAttempt(true);
    void pendingGroupAttempts.read(sessionAccountId).then(nextAttempt => {
      if (active && generation === pendingReadGeneration.current) {
        setPendingAttempt(nextAttempt);
        setPendingError('');
      }
    }).catch(() => {
      if (active && generation === pendingReadGeneration.current) setPendingError('Could not check for an unfinished group. Try again.');
    }).finally(() => {
      if (active && generation === pendingReadGeneration.current) setCheckingAttempt(false);
    });
    return () => { active = false; };
  }, [demoMode, editing, selected, sessionAccountId]));

  useFocusEffect(useCallback(() => {
    if (!selected || editing) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(undefined); return true; });
    return () => sub.remove();
  }, [selected, editing]));

  const closeEditor = useCallback(() => setEditing(undefined), []);
  const showSaved = useCallback((id?: string, message = '') => {
    setEditing(undefined);
    setSelected(id);
    setNotice(message);
  }, []);

  async function startNew() {
    const current = capture();
    if (!current() || startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    pendingReadGeneration.current += 1;
    try {
      if (sessionAccountId && !demoMode) await pendingGroupAttempts.clear(sessionAccountId);
      if (!current()) return;
      setPendingAttempt(undefined);
      setPendingError('');
      setNewEditorId(id => id + 1);
      setEditing('new');
    } catch (cause) {
      if (current()) throw cause;
    } finally {
      if (current()) {
        startingNow.current = false;
        setStarting(false);
      }
    }
  }

  return {
    attempt, capture, checkingAttempt, closeEditor, demoMode, editing, editorKey, group,
    notice, page, pendingAttempt, pendingError, retryPending, search, searching, selected,
    setEditing, setNotice, setPendingError, setSearch, setSearching, setSelected, showSaved, startNew,
    starting, startingNow, sessionAccountId,
  };
}
