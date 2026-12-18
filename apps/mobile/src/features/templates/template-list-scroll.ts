import { useCallback, useLayoutEffect, useRef } from 'react';
import type { FlatList, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

export function createListPosition() {
  let saved: { key?: string; offset: number } = { offset: 0 };
  return {
    read: () => saved,
    write: (key: string | undefined, offset: number) => { saved = { key, offset }; },
  };
}

export function useTemplateListScroll<T>(position: ReturnType<typeof createListPosition>, key: string | undefined, ready: boolean) {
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
      const desired = position.read().offset;
      const offset = Math.min(desired, Math.max(0, content - viewport));
      ref.current.scrollToOffset({ offset, animated: false });
      // Virtualized content can grow as rows are measured. Keep the target until it is reachable.
      pending.current = offset < desired;
    });
  }, [ready, position]);

  useLayoutEffect(() => {
    if (key !== undefined && position.read().key !== key) {
      if (position.read().key !== undefined) {
        ref.current?.scrollToOffset({ offset: 0, animated: false });
      }
      position.write(key, 0);
    }
    pending.current = true;
  }, [position, key]);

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
  }, [position, key, ready, restore]);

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
      if (ready && !pending.current) position.write(key, Math.max(0, nativeEvent.contentOffset.y));
    },
    onScrollBeginDrag: () => { if (ready) pending.current = false; },
  };
}
