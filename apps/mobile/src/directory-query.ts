import { createContext, createElement, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { QueryClient, notifyManager, type InfiniteData } from '@tanstack/react-query';
import { createDirectorySync } from './directory-sync';

// Publish changes in the same turn as a completed mutation, before the next tap.
notifyManager.setScheduler(queueMicrotask);

function createDirectoryClient() {
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: 0, networkMode: 'always', structuralSharing: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  } } });
  // Screen focus can end while the component is still mounted. Keep a request
  // alive only while another focused reader needs the same private page.
  const readers = new Map<string, number>();
  const observe = createDirectorySync();
  function retain(key: string) {
    readers.set(key, (readers.get(key) ?? 0) + 1);
    return () => {
      const remaining = (readers.get(key) ?? 1) - 1;
      if (remaining) readers.set(key, remaining);
      else {
        readers.delete(key);
        void client.resetQueries({ queryKey: [key], exact: true }, { cancelRefetch: true });
      }
    };
  }
  return { client, retain, observe };
}

const DirectoryContext = createContext<ReturnType<typeof createDirectoryClient> | null>(null);

export function DirectoryProvider({ children }: PropsWithChildren) {
  const [scope] = useState(createDirectoryClient);
  useEffect(() => () => scope.client.clear(), [scope]);
  return createElement(DirectoryContext.Provider, { value: scope }, children);
}

export function useDirectoryClient() {
  const scope = useContext(DirectoryContext);
  const [client] = useState(() => scope ?? createDirectoryClient());
  return client;
}

export function uniqueRows<T extends { id: string }>(data: InfiniteData<{ items: T[] }>) {
  const rows = new Map<string, T>();
  for (const page of data.pages) for (const item of page.items) rows.set(item.id, item);
  return [...rows.values()];
}
