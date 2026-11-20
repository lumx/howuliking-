import { Image } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { Avatar } from '@/components/ui';
import { themedStyles } from '@/theme';

export function ProfileAvatar({ label, assetId, sessionId, uri }: {
  label: string;
  assetId?: string | null;
  sessionId?: string;
  uri?: string;
}) {
  const styles = useStyles();
  if (uri) return <Image accessible={false} source={{ uri }} style={styles.image} />;
  if (assetId && sessionId) {
    return <AuthenticatedImage accessible={false} assetId={assetId} sessionId={sessionId} style={styles.image} />;
  }
  return <Avatar label={label} />;
}

const useStyles = themedStyles((colors) => ({
  image: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.line },
}));
