import { useState } from 'react';
import { View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Redirect, useRouter } from 'expo-router';
import { ResponseError } from '@howuliking/api-client';
import { uploadPhoto } from '@/api';
import { DoneButton, exitScreen } from '@/components/done-button';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, ErrorText, Header, Screen, ScrollScreen, TextField } from '@/components/ui';
import { themedStyles, spacing } from '@/theme';
import { useSession } from '@/state';

export default function EditProfile() {
  const { user, loading } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href="/" />;
  return <ProfileForm key={user.id} />;
}

function ProfileForm() {
  const router = useRouter();
  const styles = useStyles();
  const { sessionId, user, completeProfile } = useSession();
  const [name, setName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [photo, setPhoto] = useState<string | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const avatarId = photo === null ? null : user?.avatarId;

  async function choosePhoto() {
    setError(undefined);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1] });
      if (!result.canceled) setPhoto(result.assets[0].uri);
    } catch {
      setError('Could not open your photo library.');
    }
  }

  async function save() {
    if (saving) return;
    const handle = username.trim().toLowerCase();
    if (!name.trim() || !/^[a-z0-9_]{3,24}$/.test(handle)) {
      setError('Add your name and a username of 3–24 letters, numbers, or underscores.');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const nextAvatar = photo && sessionId ? (await uploadPhoto(photo, sessionId, 512)).id : avatarId;
      await completeProfile(name.trim(), handle, nextAvatar);
      exitScreen(router, '/(tabs)/profile');
    } catch (cause) {
      if (cause instanceof ResponseError) {
        const problem = await cause.response.json().catch(() => ({})) as { detail?: string };
        setError(problem.detail ?? 'Could not save your profile.');
      } else {
        setError(cause instanceof Error ? cause.message : 'Could not save your profile.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Edit profile" right={<DoneButton label="Cancel" fallback="/(tabs)/profile" disabled={saving} />} />
      <View style={styles.photo}>
        <ProfileAvatar label={name || 'H'} assetId={avatarId} sessionId={sessionId} uri={photo ?? undefined} />
        <Button label="Choose photo" variant="secondary" onPress={choosePhoto} disabled={saving} />
        {photo || avatarId ? <Button label="Remove photo" variant="ghost" onPress={() => setPhoto(null)} disabled={saving} /> : null}
      </View>
      <TextField label="Display name" value={name} onChangeText={setName} maxLength={80} editable={!saving} />
      <TextField label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={24} editable={!saving} />
      <ErrorText>{error}</ErrorText>
      <Button label={saving ? 'Saving…' : 'Save changes'} onPress={save} disabled={saving} />
    </ScrollScreen>
  );
}

const useStyles = themedStyles(() => ({
  photo: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
}));
