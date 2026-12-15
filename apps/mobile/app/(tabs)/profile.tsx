import { ActionRow, Divider, GalleryIcon, RowGroup, ScrollScreen } from '@/design-system/ui';
import { useRouter } from 'expo-router';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { PosterHalftone, Sticker } from '@/design-system/art';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { useSession } from '@/state';
import { bannerFills, bannerInk, profileCardColors, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

const shortcuts = [
  { label: 'Voting history', detail: 'Votes you cast', icon: 'time-outline', href: '/your-activity' },
  { label: 'Templates', detail: 'Saved questions', icon: 'documents-outline', href: '/templates' },
] as const;

const sections = [
  { label: 'Your people', rows: [
    { label: 'Friends', icon: 'people-outline', href: '/friends' },
    { label: 'Groups', icon: 'group-outline', href: '/groups' },
  ] },
  { label: 'Account', rows: [
    { label: 'Notification settings', icon: 'notifications-outline', href: '/notifications' },
    { label: 'Settings and privacy', icon: 'options-outline', href: '/settings' },
  ] },
] as const;

export default function Profile() {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const { width, fontScale } = useWindowDimensions();
  const stack = (width - 2 * spacing.md) / fontScale < 220;
  const starSize = stack ? 44 : Math.min(105, (width - 2 * spacing.md) * 0.29);
  const { user, sessionId } = useSession();
  if (!user?.username) return <AccountLoadingScreen />;
  const name = user.displayName;
  const initials = name.trim().split(/\s+/, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();

  return (
    <ScrollScreen tab>
      <Text accessibilityRole="header" style={styles.title}>Profile</Text>
      <View style={styles.identity}>
        <View pointerEvents="none" style={styles.shadow} />
        <View style={styles.poster}>
          <PosterHalftone />
          <Sticker kind="star" size={starSize} style={[styles.star, stack && styles.compactStar]} />
          <View style={styles.identityTop}>
            {user.avatarId && sessionId ? <ProfileAvatar label={name} assetId={user.avatarId} sessionId={sessionId} size={42} /> :
              <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Text allowFontScaling={false} style={styles.initials}>{initials}</Text>
              </View>}
            <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/edit-profile')}
              style={({ pressed }) => [styles.editButton, pressed && styles.pressed]}>
              <GalleryIcon name="pencil-outline" size={16} color={bannerInk} />
              <Text style={styles.edit}>Edit</Text>
            </Pressable>
          </View>
          <View style={[styles.profileCopy, stack && styles.stackedCopy]}>
            <Text style={styles.name}>{name}</Text>
            <Text style={styles.username}>@{user.username}</Text>
          </View>
        </View>
      </View>

      <View style={[styles.shortcuts, stack && styles.stackedShortcuts]}>
        {shortcuts.map(({ label, detail, icon, href }) => {
          return <Pressable key={href} accessibilityRole="button" accessibilityLabel={`${label}, ${detail}`}
            onPress={() => router.push(href)}
            style={({ pressed }) => [styles.shortcut, pressed && styles.pressed]}>
            <GalleryIcon name={icon} color={colors.ink} size={22} />
            <View>
              <Text style={styles.shortcutTitle}>{label}</Text>
              <Text style={styles.shortcutDetail}>{detail}</Text>
            </View>
          </Pressable>;
        })}
      </View>

      {sections.map(({ label, rows }) => (
        <View key={label} style={styles.section}>
          <Divider />
          <Text accessibilityRole="header" style={styles.sectionTitle}>{label}</Text>
          <RowGroup>
            {rows.map(row => <ActionRow key={row.href} label={row.label} icon={row.icon} onPress={() => router.push(row.href)} />)}
          </RowGroup>
        </View>
      ))}
    </ScrollScreen>
  );
}

const useStyles = themedStyles(colors => ({
  title: { ...typography.item, color: colors.ink, fontWeight: '700', paddingVertical: 12, minHeight: 48 },
  identity: { marginRight: 3, marginBottom: 18 },
  shadow: { position: 'absolute', top: 3, bottom: -3, left: 2, right: -2, borderRadius: 14, backgroundColor: profileCardColors.shadow },
  poster: {
    minHeight: 158, paddingHorizontal: 15, paddingBottom: 18, paddingTop: 15, borderRadius: 14, overflow: 'hidden',
    borderColor: profileCardColors.line, borderWidth: 1, backgroundColor: bannerFills.profile.main,
  },
  identityTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },
  star: { position: 'absolute', right: '8%', bottom: 13, transform: [{ rotate: '11deg' }] },
  compactStar: { right: 54, top: 11, bottom: undefined },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: profileCardColors.avatarSurface, borderWidth: 1, borderColor: profileCardColors.avatarLine,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { color: profileCardColors.avatarInk, fontSize: 16, fontWeight: '800' },
  profileCopy: { width: '68%', marginTop: 7 },
  stackedCopy: { width: '100%' },
  name: { color: bannerInk, fontSize: 38, fontWeight: '900', letterSpacing: -2.5 },
  username: { ...typography.body, color: bannerInk },
  editButton: { flexDirection: 'row', gap: spacing.xs, marginTop: -12, marginRight: -3, minWidth: 48, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  edit: { ...typography.button, color: profileCardColors.editInk, fontWeight: '700' },
  pressed: { opacity: 0.72 },
  shortcuts: { flexDirection: 'row', gap: spacing.sm },
  stackedShortcuts: { flexDirection: 'column' },
  shortcut: {
    flex: 1, minHeight: 94, justifyContent: 'space-between', gap: 10, borderRadius: 12,
    backgroundColor: colors.paper, borderColor: colors.line, borderWidth: 1, padding: 12,
  },
  shortcutTitle: { ...typography.body, color: colors.ink, fontWeight: '700', letterSpacing: -0.4 },
  shortcutDetail: { ...typography.caption, color: colors.muted, marginTop: 2 },
  section: { marginTop: spacing.lg },
  sectionTitle: { ...typography.caption, color: colors.ink, fontWeight: '800', marginVertical: spacing.sm },
}));
