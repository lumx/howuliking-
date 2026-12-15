import { type ComponentProps, type ReactNode } from 'react';
import { View } from 'react-native';
import { GalleryBack } from '../icons/gallery-art';
import { themedStyles, spacing } from '../tokens';

export type ScreenToolbarProps = {
  back: ComponentProps<typeof GalleryBack>;
  actions?: ReactNode;
};

export function ScreenToolbar({ back, actions }: ScreenToolbarProps) {
  const styles = useStyles();
  return <View style={styles.screenToolbar}>
    <View><GalleryBack {...back} /></View>
    {actions && <View style={styles.screenToolbarActions}>{actions}</View>}
  </View>;
}

const useStyles = themedStyles(() => ({
  screenToolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  screenToolbarActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 1, gap: spacing.xs },
}));
