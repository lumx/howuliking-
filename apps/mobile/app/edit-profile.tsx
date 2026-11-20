import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { DoneButton, exitScreen } from '@/components/done-button';
import { ProfilePhotoField, useProfilePhoto } from '@/components/profile-photo-field';
import { Button, Header, Notice, Screen, ScrollScreen, TextField } from '@/components/ui';
import { useSession } from '@/state';

export default function EditProfile() {
  const { user, loading } = useSession();
  if (loading) return <Screen />;
  if (!user) return <Redirect href="/" />;
  return <ProfileForm key={user.id} />;
}

function ProfileForm() {
  const router = useRouter();
  const { sessionId, user, completeProfile } = useSession();
  const [name, setName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const photo = useProfilePhoto(user?.avatarId, sessionId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function save() {
    if (saving || photo.choosing) return;
    const handle = username.trim().replace(/^@/, '').toLowerCase();
    if (!name.trim() || !/^[a-z0-9_]{3,24}$/.test(handle)) {
      setError('Add your name and a username of 3–24 letters, numbers, or underscores.');
      return;
    }
    setSaving(true);
    setError(undefined);
    let uploading = true;
    try {
      const nextAvatar = await photo.upload();
      uploading = false;
      await completeProfile(name.trim(), handle, nextAvatar);
      exitScreen(router, '/(tabs)/profile');
    } catch (cause) {
      if (!uploading) setError(await photo.describeSaveError(cause, 'Couldn’t save your profile. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Edit profile" right={<DoneButton label="Cancel" fallback="/(tabs)/profile" disabled={saving} />} />
      <ProfilePhotoField label={name || 'H'} photo={photo} disabled={saving} />
      <TextField label="Display name" value={name} onChangeText={(value) => { setName(value); setError(undefined); }}
        autoCapitalize="words" maxLength={80} editable={!saving} />
      <TextField label="Username" value={username} onChangeText={(value) => { setUsername(value); setError(undefined); }}
        autoCapitalize="none" autoCorrect={false} maxLength={25} editable={!saving} />
      <Notice message={error ?? ''} />
      <Button label={saving ? 'Saving…' : 'Save changes'} onPress={save} disabled={saving || photo.choosing} />
    </ScrollScreen>
  );
}
