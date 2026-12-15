import { useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { spacing } from '../tokens';

export function useContentWidth() {
  const { width, fontScale } = useWindowDimensions();
  const [laidOutWidth, setLaidOutWidth] = useState<number>();
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => setLaidOutWidth(nativeEvent.layout.width);
  const availableWidth = Math.max(0, Math.min(laidOutWidth ?? width - 2 * spacing.md, width));
  return { onLayout, availableWidth, textWidth: availableWidth / fontScale, fontScale };
}
