import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api } from '@/api';
import type { DataExportStatus } from '@howuliking/api-client';

export function useDataExport(sessionId?: string) {
  const [result, setResult] = useState<{ sessionId: string; status?: DataExportStatus; failed?: boolean }>();
  const pending = useRef<AbortController | undefined>(undefined);

  const setStatus = useCallback((status: DataExportStatus) => {
    pending.current?.abort();
    if (sessionId) setResult({ sessionId, status });
  }, [sessionId]);

  const refresh = useCallback(async () => {
    if (!sessionId) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    try {
      const status = await api.dataExport(sessionId, request.signal);
      if (!request.signal.aborted) setResult({ sessionId, status });
    } catch {
      if (!request.signal.aborted) setResult({ sessionId, failed: true });
    }
  }, [sessionId]);

  useFocusEffect(useCallback(() => {
    if (!sessionId) return;
    void refresh();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      app.remove();
      pending.current?.abort();
    };
  }, [refresh, sessionId]));

  const visible = result?.sessionId === sessionId ? result : undefined;
  const status = visible?.status;
  const refreshAt = (status?.nextRequestAt ?? status?.expiresAt)?.getTime();

  useFocusEffect(useCallback(() => {
    if (status?.state === 'PREPARING') {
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
  }, [status?.state, refreshAt, refresh]));

  return { status: visible?.status, failed: visible?.failed, refresh, setStatus };
}
