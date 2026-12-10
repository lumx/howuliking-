import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api } from '@/api';
import { accessDenialStatus } from '@/api-errors';
import type { DataExportStatus } from '@howuliking/api-client';

type ExportRefresh = { sessionId: string; controller: AbortController; result: Promise<DataExportStatus | undefined> };

export function useDataExport(sessionId?: string, trackDelivery = false) {
  const [result, setResult] = useState<{ sessionId: string; status?: DataExportStatus; failed?: boolean }>();
  const pending = useRef<ExportRefresh | undefined>(undefined);

  const setStatus = useCallback((status: DataExportStatus) => {
    pending.current?.controller.abort();
    pending.current = undefined;
    if (sessionId) setResult({ sessionId, status });
  }, [sessionId]);

  const refresh = useCallback(() => {
    if (!sessionId) return Promise.resolve(undefined);
    if (pending.current?.sessionId === sessionId) return pending.current.result;
    pending.current?.controller.abort();
    const controller = new AbortController();
    const result = Promise.resolve().then(async () => {
      try {
        if (controller.signal.aborted) return;
        const status = await api.dataExport(sessionId, controller.signal);
        if (controller.signal.aborted) return;
        setResult({ sessionId, status });
        return status;
      } catch (cause) {
        if (controller.signal.aborted) return;
        const accessLost = accessDenialStatus(cause) !== undefined;
        setResult(previous => ({
          sessionId,
          status: !accessLost && previous?.sessionId === sessionId ? previous.status : undefined,
          failed: true,
        }));
      } finally {
        if (pending.current?.controller === controller) pending.current = undefined;
      }
    });
    pending.current = { sessionId, controller, result };
    return result;
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    if (!sessionId) return;
    void refresh();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      app.remove();
      pending.current?.controller.abort();
      pending.current = undefined;
    };
  }, [refresh, sessionId]));

  const visible = result?.sessionId === sessionId ? result : undefined;
  const status = visible?.status;
  const deadline = (status?.nextRequestAt ?? status?.expiresAt)?.getTime();
  const resendAt = trackDelivery ? status?.nextResendAt?.getTime() : undefined;
  const refreshAt = resendAt !== undefined
    ? Math.min(resendAt, deadline ?? resendAt)
    : deadline;
  const shouldPoll = status?.state === 'PREPARING' || (trackDelivery && !!status && (visible?.failed ||
    (status.state === 'READY' && (status.deliveryState === 'QUEUED' || status.deliveryState === 'RETRYING'))));

  useFocusEffect(useCallback(() => {
    if (shouldPoll) {
      const timer = setInterval(() => {
        if (AppState.currentState === 'active') void refresh();
      }, 30_000);
      return () => clearInterval(timer);
    }
    if (refreshAt !== undefined) {
      const wait = refreshAt - Date.now();
      const timer = setTimeout(() => {
        if (AppState.currentState === 'active') void refresh();
      }, Math.max(1000, wait + 1000));
      return () => clearTimeout(timer);
    }
  }, [shouldPoll, refreshAt, refresh]));

  return { status: visible?.status, failed: visible?.failed, refresh, setStatus };
}
