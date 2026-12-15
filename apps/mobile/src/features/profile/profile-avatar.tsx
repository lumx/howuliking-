import { File, Paths } from 'expo-file-system';
import { Image, Text, View } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { avatarColors, themedStyles } from '@/design-system/tokens';

export function ProfileAvatar({ label, assetId, sessionId, uri, size = 40 }: {
  label: string;
  assetId?: string | null;
  sessionId?: string;
  uri?: string;
  size?: number;
}) {
  const styles = useStyles();
  if (!uri && sessionId === 'demo:me' && assetId && /^[0-9a-f-]{36}$/.test(assetId)) {
    uri = new File(Paths.document, `hul-demo-avatar-${assetId}.jpg`).uri;
  }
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
  frame: { alignItems: 'center', justifyContent: 'center', backgroundColor: avatarColors.surface, borderColor: avatarColors.line, borderWidth: 1, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  initial: { color: avatarColors.ink, fontWeight: '800' },
}));
