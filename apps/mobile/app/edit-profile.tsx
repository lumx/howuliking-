import { useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { ResponseError } from '@howuliking/api-client';
import { uploadPhoto } from '@/api';
import { AuthenticatedImage } from '@/media';
import { Avatar, Button, Header, Screen, TextField } from '@/components/ui';
import { themedStyles, spacing, typography } from '@/theme';
import { useSession } from '@/state';

export default function EditProfile() {
  const styles = useStyles();
  const { sessionId, user, completeProfile } = useSession();
  const [name, setName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [photo, setPhoto] = useState<string | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const source = photo ? { uri: photo } : undefined;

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
    const handle = username.trim().toLowerCase();
    if (!name.trim() || !/^[a-z0-9_]{3,24}$/.test(handle)) {
      setError('Add your name and a username of 3–24 letters, numbers, or underscores.');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const avatarId = photo && sessionId ? (await uploadPhoto(photo, sessionId, 512)).id
        : photo === null ? null : user?.avatarId;
      await completeProfile(name.trim(), handle, avatarId);
      router.back();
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

  return <Screen>
    <ScrollView keyboardShouldPersistTaps="handled">
      <Header title="Edit profile" right={<Button label="Cancel" variant="ghost" onPress={() => router.back()} disabled={saving} />} />
      <View style={styles.photo}>
        {source ? <Image source={source} style={styles.avatar} />
          : user?.avatarId && sessionId ? <AuthenticatedImage assetId={user.avatarId} sessionId={sessionId} style={styles.avatar} />
          : <Avatar label={name || 'H'} />}
        <Button label="Choose photo" variant="secondary" onPress={choosePhoto} disabled={saving} />
        {source ? <Button label="Remove" variant="ghost" onPress={() => setPhoto(null)} disabled={saving} /> : null}
      </View>
      <TextField label="Display name" value={name} onChangeText={setName} maxLength={80} editable={!saving} />
      <TextField label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={24} editable={!saving} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label={saving ? 'Saving…' : 'Save changes'} onPress={save} disabled={saving} />
    </ScrollView>
  </Screen>;
}

const useStyles = themedStyles((colors) => ({
  photo: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.line },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.xs },
}));
