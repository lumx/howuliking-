import { useProductAnalytics } from '@/product-analytics';
import { randomUUID as analyticsVisitId } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { Round, RoundResults } from '@howuliking/api-client';

export function useRoundObservation(id: string, pushInvite?: string, round?: Pick<Round, 'role'>, results?: RoundResults) {
  const { begin, record, currentGrant, choice, pending: withdrawing, busy: changingChoice } = useProductAnalytics();
  const [pushReadyAt, setPushReadyAt] = useState<Date>();
  const handledPushReadyAt = useRef<Date>(undefined);
  useEffect(() => {
    if (!pushReadyAt || pushReadyAt === handledPushReadyAt.current || !choice || !pushInvite) return;
    handledPushReadyAt.current = pushReadyAt;
    if (choice.available && choice.enabled && !withdrawing && !changingChoice) {
      record('PUSH_BALLOT_READY', undefined, undefined,
        { dispatchId: pushInvite, notificationKind: 'ROUND_INVITE', destinationId: id }, pushReadyAt);
    }
  }, [pushReadyAt, choice, pushInvite, withdrawing, changingChoice, record, id]);
  const observation = useRef<{ record: ReturnType<typeof begin>; visit: string; start: number; ended: boolean; results: boolean }>(undefined);
  useFocusEffect(useCallback(() => {
    const visit = analyticsVisitId();
    const record = begin();
    observation.current = { record, visit, start: performance.now(), ended: false, results: false };
    record('BALLOT_OPEN', id, visit);
    return () => { observation.current = undefined; };
  }, [id, begin]));
  const ballotOutcome = useCallback((failed: boolean) => {
    const open = observation.current;
    if (!open || open.ended) return;
    open.ended = true;
    if (!failed && pushInvite) setPushReadyAt(new Date());
    open.record(failed ? 'BALLOT_LOAD_FAILED' : performance.now()-open.start <= 3000
      ? 'BALLOT_READY_FAST' : 'BALLOT_READY_SLOW', id, open.visit);
  }, [id, pushInvite]);
  useEffect(() => {
    const open = observation.current;
    if (round?.role === 'HOST' && results?.summary && open && !open.results) {
      open.results = true;
      open.record('RESULTS_OPEN', id);
    }
  }, [id, results, round?.role]);
  return { currentGrant, ballotOutcome };
}
