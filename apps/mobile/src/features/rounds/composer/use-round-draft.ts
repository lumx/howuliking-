import { useCallback, useEffect, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { newIdempotencyKey } from '@/api';
import { readRoundDraft, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';

function blankDraft(): RoundDraft {
  return {
    title: '', questions: [{ id: randomUUID(), prompt: 'Overall', position: 0 }], untouchedStarter: true,
    friendIds: [], groupIds: [], step: 'moment',
    idempotencyKey: newIdempotencyKey(),
  };
}

export function useRoundDraft(accountId: string) {
  const [draft, setDraft] = useState<RoundDraft>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  // Photo selection and publishing can both start before the next render.
  const operationRef = useRef<'photo' | 'publishing' | 'sent'>(undefined);
  const currentDraft = useRef<RoundDraft>(undefined);

  const getCurrentDraft = useCallback(() => currentDraft.current, []);
  const showDraft = useCallback((next: RoundDraft) => {
    currentDraft.current = next;
    setDraft(next);
  }, []);

  // Edits stay visible on failure. A commit must be durable before it replaces the draft.
  const saveEdits = useCallback(async (next: RoundDraft, mode: 'edit' | 'commit' = 'commit') => {
    showDraft(next);
    try {
      await saveRoundDraft(accountId, next, mode);
      setSaveFailed(false);
      return true;
    } catch {
      setSaveFailed(true);
      return false;
    }
  }, [accountId, showDraft]);

  useEffect(() => {
    let active = true;
    void readRoundDraft(accountId).then((saved) => {
      if (!active) return;
      showDraft(saved ?? blankDraft());
    }).catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [accountId, loadAttempt, showDraft]);

  const commitDraft = useCallback(async (next: RoundDraft) => {
    await saveRoundDraft(accountId, next);
    showDraft(next);
    setSaveFailed(false);
  }, [accountId, showDraft]);

  function retryLoad() {
    setLoadFailed(false);
    setLoadAttempt(attempt => attempt + 1);
  }

  function retrySave() {
    const latest = getCurrentDraft();
    if (latest) void saveEdits(latest);
  }

  return {
    draft, operationRef, getCurrentDraft, loadFailed, retryLoad, saveFailed, setSaveFailed, retrySave,
    saveEdits, commitDraft,
  };
}
