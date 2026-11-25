import { useRouter } from 'expo-router';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { ActionRow } from '@/components/action-row';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Header, ScrollScreen } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

const profileMenu = [
  { label: 'Your activity', icon: 'time-outline', href: '/your-activity' },
  { label: 'Friends', icon: 'people-outline', href: '/friends' },
  { label: 'Groups', icon: 'albums-outline', href: '/groups' },
  { label: 'Templates', icon: 'list-outline', href: '/templates' },
  { label: 'Notification settings', icon: 'notifications-outline', href: '/notifications' },
  { label: 'Settings and privacy', icon: 'settings-outline', href: '/settings' },
] as const;

export default function Profile() {
  const router = useRouter();
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stack = (width - 2 * spacing.md) / fontScale < 270;
  const { user, sessionId } = useSession();

  return (
    <ScrollScreen tab>
      <Header title="Profile" />
      <View style={[styles.profile, stack && styles.stackedProfile]}>
        <ProfileAvatar label={user?.displayName || 'H'} assetId={user?.avatarId} sessionId={sessionId} size={64} />
        <View style={!stack && styles.profileCopy}>
          <Text style={styles.name}>{user?.displayName || 'Your name'}</Text>
          <Text style={styles.username}>@{user?.username || 'username'}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/edit-profile')} style={styles.editButton}>
          <Text style={styles.edit}>Edit</Text>
        </Pressable>
      </View>

      {profileMenu.map(({ label, icon, href }) => (
        <ActionRow key={href} label={label} icon={icon} onPress={() => router.push(href)} />
      ))}
    </ScrollScreen>
  );
}

const useStyles = themedStyles((colors) => ({
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.line },
  stackedProfile: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.sm },
  profileCopy: { flex: 1 },
  name: { ...typography.item, color: colors.ink },
  username: { ...typography.caption, color: colors.muted, marginTop: 2 },
  editButton: { paddingHorizontal: spacing.sm, minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' },
  edit: { ...typography.button, color: colors.action },
}));
