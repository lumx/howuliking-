import { Button, GalleryIcon } from '@/design-system/ui';
import { memo, useState } from 'react';
import { Image, Pressable, Text, View, useWindowDimensions, type ImageProps } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { mediaColors, useColors } from '@/design-system/tokens';
import { useStyles } from './styles';

export const RoundPhoto = memo(function RoundPhoto({ assetId, sessionId, compact, onOpen, demoPhoto }: {
  assetId: string;
  sessionId?: string;
  compact?: boolean;
  onOpen?: () => void;
  demoPhoto?: ImageProps['source'];
}) {
  const styles = useStyles();
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [viewerWidth, setViewerWidth] = useState(0);
  const [aspectRatio, setAspectRatio] = useState(0);
  const viewerHeight = Math.min(height * 0.62, viewerWidth && aspectRatio ? viewerWidth / aspectRatio : 240);
  const previewStyle = compact ? styles.compactPreview : styles.preview;
  const imageProps: ImageProps = {
    accessible: !onOpen, accessibilityLabel: onOpen ? undefined : 'Round photo', accessibilityRole: 'image',
    resizeMode: onOpen ? 'cover' : 'contain', style: [styles.photo, onOpen ? previewStyle : { height: viewerHeight }],
    onLoad: onOpen ? undefined : ({ nativeEvent: { source } }) => {
      if (source.width > 0 && source.height > 0) setAspectRatio(source.width / source.height);
    },
  };
  const image = demoPhoto ? <Image {...imageProps} source={demoPhoto} /> : <AuthenticatedImage {...imageProps}
    assetId={assetId} sessionId={sessionId} variant={compact ? 'THUMBNAIL' : undefined}
    fallback={(status, retry) => (
      <View style={[styles.photoPlaceholder, onOpen ? previewStyle : styles.fullPlaceholder]}>
        <GalleryIcon name="image-outline" color={colors.muted} size={compact ? 20 : 24} />
        {!compact ? <Text accessibilityLiveRegion={onOpen ? 'none' : 'polite'} style={styles.note}>
          {status === 'loading' ? 'Loading photo…' : 'Couldn’t load this photo.'}
        </Text> : null}
        {!onOpen && status === 'unavailable'
          ? <Button label="Retry photo" onPress={retry} variant="secondary" /> : null}
      </View>
    )} />;
  if (!onOpen) return <View onLayout={({ nativeEvent }) => setViewerWidth(nativeEvent.layout.width)}>{image}</View>;
  return (
    <Pressable style={[styles.photoFrame, compact && styles.compactPreview]} onPress={onOpen}
      accessibilityRole="button" accessibilityLabel="Open full-size photo">
      {image}
      <View style={styles.viewPhoto}><GalleryIcon name="eye-outline" size={16} color={mediaColors.overlayFill} /></View>
    </Pressable>
  );
});
