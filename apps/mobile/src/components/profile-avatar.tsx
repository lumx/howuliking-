import { Image, Text, View } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { themedStyles } from '@/theme';

export function ProfileAvatar({ label, assetId, sessionId, uri, size = 40 }: {
  label: string;
  assetId?: string | null;
  sessionId?: string;
  uri?: string;
  size?: number;
}) {
  const styles = useStyles();
  const frame = { width: size, height: size, borderRadius: size / 2 };
  const fallback = <Text allowFontScaling={false} style={[styles.initial, { fontSize: size * 0.42 }]}>
    {Array.from(label.trim())[0]?.toLocaleUpperCase() ?? '?'}
  </Text>;
  return (
    <View style={[styles.frame, frame]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {uri ? <Image accessible={false} source={{ uri }} style={styles.image} />
        : assetId && sessionId
          ? <AuthenticatedImage accessible={false} assetId={assetId} sessionId={sessionId} style={styles.image} fallback={fallback} />
          : fallback}
    </View>
  );
}

const useStyles = themedStyles(() => ({
  frame: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#D7BDF7', borderColor: '#262333', borderWidth: 1, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  initial: { color: '#211D31', fontWeight: '800' },
}));
