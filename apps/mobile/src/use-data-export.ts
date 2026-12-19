import { useCallback, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { createApiConfiguration } from '@/api';
import { accessDenialStatus } from '@/api-errors';
import { DataExportsApi, type DataExportStatus } from '@howuliking/api-client';

export function useDataExport(sessionId?: string, trackDelivery = false) {
  const [cache] = useState(() => new QueryClient());
  const { data, isError, refetch } = useQuery({
    queryKey: ['export', sessionId], enabled: false, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: async ({ signal }) => {
      try {
        return await new DataExportsApi(createApiConfiguration({ sessionId })).getDataExport({ signal });
      } catch (cause) {
        // A denial must erase the last success, even if the next check fails offline.
        if (accessDenialStatus(cause)) return null;
        throw cause;
      }
    },
  }, cache);
  const status = data ?? undefined;
  const failed = isError || data === null;
  const setStatus = useCallback((next: DataExportStatus) => {
    if (!sessionId) return;
    void cache.cancelQueries();
    cache.setQueryData(['export', sessionId], next);
  }, [cache, sessionId]);
  const refresh = useCallback(async () => {
    if (!sessionId) return;
    const result = await refetch({ cancelRefetch: false });
    if (result.isSuccess) return result.data ?? undefined;
  }, [refetch, sessionId]);

  useFocusEffect(useCallback(() => {
    if (!sessionId) return;
    void refresh();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      app.remove();
      void cache.cancelQueries();
    };
  }, [cache, refresh, sessionId]));

  const deadline = (status?.nextRequestAt ?? status?.expiresAt)?.getTime();
  const resendAt = trackDelivery ? status?.nextResendAt?.getTime() : undefined;
  const refreshAt = resendAt !== undefined
    ? Math.min(resendAt, deadline ?? resendAt)
    : deadline;
  const shouldPoll = status?.state === 'PREPARING' || (trackDelivery && !!status && (failed ||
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

  return { status, failed, refresh, setStatus };
}
