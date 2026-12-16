import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { privateViewTiming } from '@/client-policy';
import type { FeedPage } from '@/feed-pages';
import type { FeedItem } from './feed-sections';

export function useFeedExpiration(pages?: FeedPage<FeedItem>[], retryAt?: number) {
  const [rowRevision, redrawVisibleRows] = useState(0);
  useEffect(() => {
    if (retryAt === undefined) return;
    const deadline = retryAt;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function releaseRetry() {
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(releaseRetry, Math.min(remaining, 2_147_483_647));
      else redrawVisibleRows(value => value + 1);
    }
    releaseRetry();
    return () => clearTimeout(timer);
  }, [retryAt]);
  useFocusEffect(useCallback(() => {
    if (!pages) return;
    const deadlines = [...new Set(pages.map(page => (page.verifiedAt ?? 0) + privateViewTiming.maxAgeMs))].sort((a, b) => a - b);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule() {
      const now = performance.now();
      const next = deadlines.find(deadline => deadline > now);
      if (next !== undefined) timer = setTimeout(() => {
        redrawVisibleRows(value => value + 1);
        schedule();
      }, Math.ceil(next - now));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [pages]));

  const verified = useMemo(() => {
    const times = new Map<string, number>();
    for (const page of pages ?? []) {
      for (const item of page.items) {
        if (!times.has(item.id) && page.verifiedAt !== undefined) times.set(item.id, page.verifiedAt);
      }
    }
    return times;
  }, [pages]);
  return { verified, rowRevision, redrawVisibleRows };
}
