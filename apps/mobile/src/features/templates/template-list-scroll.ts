import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import type { FlatList, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

export type ListPosition = { key?: string; offset: number };

export function useTemplateListScroll<T>(positionRef: RefObject<ListPosition>, key: string | undefined, ready: boolean) {
  const ref = useRef<FlatList<T>>(null);
  const layout = useRef({ viewport: 0, content: 0 });
  const pending = useRef(true);
  const frame = useRef<number | undefined>(undefined);

  const restore = useCallback(() => {
    if (!ready || !pending.current || frame.current !== undefined
      || !layout.current.viewport || !layout.current.content) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const { viewport, content } = layout.current;
      if (!ref.current || !pending.current) return;
      const desired = positionRef.current.offset;
      const offset = Math.min(desired, Math.max(0, content - viewport));
      ref.current.scrollToOffset({ offset, animated: false });
      // Virtualized content can grow as rows are measured. Keep the target until it is reachable.
      pending.current = offset < desired;
    });
  }, [ready, positionRef]);

  useLayoutEffect(() => {
    if (key !== undefined && positionRef.current.key !== key) {
      if (positionRef.current.key !== undefined) {
        ref.current?.scrollToOffset({ offset: 0, animated: false });
      }
      positionRef.current.key = key;
      positionRef.current.offset = 0;
    }
    pending.current = true;
  }, [positionRef, key]);

  useLayoutEffect(() => {
    if (!ready) {
      layout.current.content = 0;
      pending.current = true;
    } else restore();
    return () => {
      if (frame.current !== undefined) {
        cancelAnimationFrame(frame.current);
        frame.current = undefined;
      }
    };
  }, [positionRef, key, ready, restore]);

  return {
    ref,
    scrollEventThrottle: 16,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      layout.current.viewport = nativeEvent.layout.height;
      restore();
    },
    onContentSizeChange: (_width: number, height: number) => {
      if (ready) layout.current.content = height;
      restore();
    },
    onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (ready && !pending.current) positionRef.current.offset = Math.max(0, nativeEvent.contentOffset.y);
    },
    onScrollBeginDrag: () => { if (ready) pending.current = false; },
  };
}
