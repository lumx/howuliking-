import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { View, type SectionListProps } from 'react-native';
import type { FeedItem, FeedSection } from '@/use-home-feed';

export type FeedCellProps = ComponentProps<NonNullable<SectionListProps<FeedItem, FeedSection>['CellRendererComponent']>>;
export type FeedGeometry = {
  suspended: boolean;
  heights: Map<string, number>;
  canView: (id: string) => boolean;
};
export const FeedLayout = createContext<FeedGeometry | null>(null);

export function FeedCell({ cellKey, children, item, onFocusCapture, onLayout, style }: FeedCellProps) {
  const geometry = useContext(FeedLayout);
  const entry = item as FeedItem | FeedSection | undefined;
  const available = !geometry || (entry && 'id' in entry ? geometry.canView(entry.id)
    : !entry || entry.data.some(row => geometry.canView(row.id)));
  const height = geometry?.heights.get(cellKey);
  const reserveHeight = (geometry?.suspended || !available) && height !== undefined;
  return (
    <View
      collapsable={false}
      style={[style, reserveHeight && { height }]}
      onFocusCapture={onFocusCapture}
      onLayout={event => {
        if (geometry && !geometry.suspended && available) geometry.heights.set(cellKey, event.nativeEvent.layout.height);
        onLayout?.(event);
      }}>
      {geometry?.suspended ? null : children}
    </View>
  );
}

export function FeedAdornment({ name, children }: { name: string; children: ReactNode }) {
  const geometry = useContext(FeedLayout);
  if (!geometry) return children;
  return <View
    collapsable={false}
    style={geometry.suspended ? { height: geometry.heights.get(name) } : undefined}
    onLayout={event => {
      if (!geometry.suspended) geometry.heights.set(name, event.nativeEvent.layout.height);
    }}>
    {geometry.suspended ? null : children}
  </View>;
}
