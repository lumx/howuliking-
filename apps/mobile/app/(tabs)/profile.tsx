import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { type ComponentProps, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AuthenticatedImage } from '@/media';
import { Avatar, Card, Header, Screen } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export default function Profile() {
  const styles = useStyles();
  const { user, sessionId } = useSession();

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Header title="Profile" />
        <Card style={styles.profileCard}>
          {user?.avatarId && sessionId
            ? <AuthenticatedImage assetId={user.avatarId} sessionId={sessionId} style={styles.avatar} />
            : <Avatar label={user?.displayName || 'H'} />}
          <View style={styles.profileCopy}>
            <Text style={styles.name}>{user?.displayName || 'Your name'}</Text>
            <Text style={styles.username}>@{user?.username || 'username'}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/edit-profile')} style={styles.editButton}>
            <Text style={styles.edit}>Edit</Text>
          </Pressable>
        </Card>
        <MenuSection title="Your space">
          <Menu label="Friends" icon="people-outline" onPress={() => router.push('/friends')} />
          <Menu label="Manage groups" icon="albums-outline" onPress={() => router.push('/groups')} />
          <Menu label="Templates" icon="list-outline" onPress={() => router.push('/templates')} />
        </MenuSection>
        <MenuSection title="Settings">
          <Menu label="Notifications" icon="notifications-outline" onPress={() => router.push('/notifications')} />
          <Menu label="Settings and privacy" icon="settings-outline" onPress={() => router.push('/settings')} />
        </MenuSection>
      </ScrollView>
    </Screen>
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

function Menu({ label, icon, onPress }: { label: string; icon: ComponentProps<typeof Ionicons>['name']; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.menu, pressed && styles.pressed]}>
      <Ionicons accessible={false} name={icon} size={21} color={colors.ink} />
      <Text style={styles.menuLabel}>{label}</Text>
      <Ionicons accessible={false} name="chevron-forward" size={16} color={colors.muted} />
    </Pressable>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.xl },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.line },
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  profileCopy: { flex: 1 },
  name: { ...typography.heading, color: colors.ink, fontSize: 20 },
  username: { ...typography.caption, color: colors.muted, marginTop: 2 },
  editButton: { paddingHorizontal: spacing.sm, minHeight: 44, justifyContent: 'center' },
  edit: { ...typography.caption, color: colors.coral },
  section: { ...typography.caption, color: colors.muted, marginTop: spacing.md, marginBottom: spacing.sm },
  menuGroup: { borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.paper, overflow: 'hidden' },
  menu: { flexDirection: 'row', alignItems: 'center', minHeight: 56, padding: spacing.md, gap: spacing.sm },
  menuLabel: { ...typography.body, color: colors.ink, flex: 1 },
  pressed: { backgroundColor: colors.coralSoft },
}));
