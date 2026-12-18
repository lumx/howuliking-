import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import type { TemplateAttempt } from '../save-template';
import { TemplateBackupError, type TemplateDraft } from './model';
import { forgetDraft, storeDraft, type TemplateRecovery } from './template-recovery';

const writeIntervalMs = 250;

// The library is keyed by account and session. Each editor owns a separate journal entry.
export function useTemplateRecovery(owner: string | undefined, reportError: (message: string) => void) {
  const recoveryId = useRef<string | null>(null);
  const attemptRef = useRef<TemplateAttempt | null>(null);
  const pending = useRef<TemplateDraft | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [previousAudience, setPreviousAudience] = useState<TemplateAttempt['input']['visibility']>();
  const [recovered, setRecovered] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');

  const cancelPending = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    pending.current = undefined;
  }, []);

  const checkpoint = useCallback(async (draft: TemplateDraft) => {
    cancelPending();
    if (!owner) return;
    const id = recoveryId.current ??= randomUUID();
    try {
      await storeDraft(owner, id, { draft, attempt: attemptRef.current });
      if (id === recoveryId.current) setRecoveryError('');
    } catch {
      const message = 'Couldn’t back up these edits on this phone.';
      if (id === recoveryId.current) setRecoveryError(message);
      throw new TemplateBackupError(message);
    }
  }, [cancelPending, owner]);

  const flush = useCallback(() => {
    if (pending.current) void checkpoint(pending.current).catch(() => {});
  }, [checkpoint]);

  const autosave = useCallback((draft: TemplateDraft) => {
    // Persist the first change immediately. Bound the delay even during continuous typing.
    if (!recoveryId.current) {
      void checkpoint(draft).catch(() => {});
      return;
    }
    pending.current = draft;
    timer.current ??= setTimeout(flush, writeIntervalMs);
  }, [checkpoint, flush]);

  useFocusEffect(useCallback(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') flush();
    });
    return () => { listener.remove(); flush(); };
  }, [flush]));

  function restore(entry: TemplateRecovery & { id: string }) {
    recoveryId.current = entry.id;
    attemptRef.current = entry.attempt;
    setPreviousAudience(entry.attempt?.id ? undefined : entry.attempt?.input.visibility);
    setRecovered(true);
  }

  const finishDraft = useCallback(() => {
    cancelPending();
    const id = recoveryId.current;
    recoveryId.current = null;
    attemptRef.current = null;
    setPreviousAudience(undefined);
    setRecovered(false);
    setRecoveryError('');
    if (owner && id) void forgetDraft(owner, id).catch(() => reportError('Couldn’t remove the unfinished copy from this phone.'));
  }, [cancelPending, owner, reportError]);

  return { attemptRef, previousAudience, setPreviousAudience, restore, recovered, recoveryError, autosave, checkpoint, finishDraft };
}
