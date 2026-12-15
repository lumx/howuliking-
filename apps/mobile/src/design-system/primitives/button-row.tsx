import { type PropsWithChildren, Children } from 'react';
import { View } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { themedStyles, spacing } from '../tokens';
import { InButtonRow } from './button';

export function ButtonRow({ children, minButtonWidth }: PropsWithChildren<{ minButtonWidth?: number }>) {
  const styles = useStyles();
  const { onLayout, availableWidth, fontScale } = useContentWidth();
  const buttons = Children.toArray(children);
  const minWidth = minButtonWidth ?? (buttons.length > 2 ? 104 : 136);
  const stacked = buttons.length > 1
    && availableWidth < buttons.length * minWidth * fontScale + (buttons.length - 1) * spacing.sm;
  return <View onLayout={onLayout} style={[styles.buttonRow, stacked && styles.stackedButtonRow]}>
    <InButtonRow.Provider value={!stacked}>
      {Children.map(buttons, button => <View style={stacked ? undefined : styles.buttonCell}>{button}</View>)}
    </InButtonRow.Provider>
  </View>;
}

const useStyles = themedStyles(() => ({
  buttonRow: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm },
  stackedButtonRow: { flexDirection: 'column', gap: 0 },
  buttonCell: { flex: 1, minWidth: 0 },
}));
