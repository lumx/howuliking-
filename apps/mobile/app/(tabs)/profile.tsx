import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ActionRow } from '@/components/action-row';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Card, Header, ScrollScreen } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

export default function Profile() {
  const router = useRouter();
  const styles = useStyles();
  const { user, sessionId } = useSession();

  return (
    <ScrollScreen tab>
      <Header title="Profile" />
      <Card style={styles.profileCard}>
        <ProfileAvatar label={user?.displayName || 'H'} assetId={user?.avatarId} sessionId={sessionId} />
        <View style={styles.profileCopy}>
          <Text style={styles.name}>{user?.displayName || 'Your name'}</Text>
          <Text style={styles.username}>@{user?.username || 'username'}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/edit-profile')} style={styles.editButton}>
          <Text style={styles.edit}>Edit</Text>
        </Pressable>
      </Card>
      <MenuSection title="Your space">
        <ActionRow label="Friends" icon="people-outline" onPress={() => router.push('/friends')} />
        <ActionRow label="Manage groups" icon="albums-outline" onPress={() => router.push('/groups')} />
        <ActionRow label="Templates" icon="list-outline" onPress={() => router.push('/templates')} />
      </MenuSection>
      <MenuSection title="Settings">
        <ActionRow label="Notifications" icon="notifications-outline" onPress={() => router.push('/notifications')} />
        <ActionRow label="Settings and privacy" icon="settings-outline" onPress={() => router.push('/settings')} />
      </MenuSection>
    </ScrollScreen>
  );
}

function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <>
      <Text accessibilityRole="header" style={styles.section}>{title}</Text>
      <View style={styles.menuGroup}>{children}</View>
    </>
  );
}

const useStyles = themedStyles((colors) => ({
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  profileCopy: { flex: 1 },
  name: { ...typography.heading, color: colors.ink, fontSize: 20 },
  username: { ...typography.caption, color: colors.muted, marginTop: 2 },
  editButton: { paddingHorizontal: spacing.sm, minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' },
  edit: { ...typography.caption, color: colors.coral },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  menuGroup: { borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.paper, overflow: 'hidden' },
}));
