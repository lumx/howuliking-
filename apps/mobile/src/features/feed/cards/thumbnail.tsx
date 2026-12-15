import { Image, View, type ImageSourcePropType } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { GalleryIcon, type GalleryIconName } from '@/design-system/ui';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';

export function Thumbnail({ assetId, sessionId, icon, demoPhoto }: {
  assetId?: string; sessionId?: string; icon: GalleryIconName; demoPhoto?: ImageSourcePropType;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.thumbnail} pointerEvents="none"
      accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <GalleryIcon name={icon} size={18} color={colors.muted} />
      {demoPhoto ? <Image source={demoPhoto} style={styles.photo} accessible={false} /> : assetId && sessionId ? (
        <AuthenticatedImage
          accessible={false}
          style={styles.photo}
          assetId={assetId}
          sessionId={sessionId}
          variant="THUMBNAIL"
        />
      ) : null}
    </View>
  );
}
