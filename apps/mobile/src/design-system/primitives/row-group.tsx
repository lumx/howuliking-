import { type PropsWithChildren, Children } from 'react';
import { View } from 'react-native';
import { Divider } from './divider';

export function RowGroup({ children }: PropsWithChildren) {
  const rows = Children.toArray(children);
  return <View>
    {Children.map(rows, (row, index) => <>{index > 0 && <Divider />}{row}</>)}
  </View>;
}
