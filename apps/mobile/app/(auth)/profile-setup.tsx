import { useCallback, useState } from 'react';
import { Redirect, useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { Button, ErrorState, Header, Notice, Screen, ScrollScreen, TextField } from '@/components/ui';
import { ProfilePhotoField, useProfilePhoto } from '@/components/profile-photo-field';
import { TermsLink } from '@/components/terms-consent';
import { profileReturnPath, type ProfilePickerDraft } from '@/picker-recovery';
import { usernameHint, usernamePattern } from '@/api';
import { useSession } from '@/state';

export default function ProfileSetup() {
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { user, loading, sessionError, reloadProfile } = useSession();
  const returnPath = profileReturnPath(redirect);

  if (loading) return <Screen />;
  if (sessionError) return (
    <ScrollScreen>
      <Header title="Your profile" />
      <ErrorState message="Couldn’t open your profile. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => void reloadProfile() }} />
    </ScrollScreen>
  );
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (user.username) return <Redirect href={(returnPath ?? '/(tabs)') as Href} />;
  return <ProfileSetupForm key={user.id} redirect={returnPath} />;
}

function ProfileSetupForm({ redirect }: { redirect?: string }) {
  const router = useRouter();
  const { sessionId, sessionAccountId, acceptTerms, completeProfile } = useSession();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const restoreDraft = useCallback((draft: ProfilePickerDraft) => {
    setName(draft.name);
    setUsername(draft.username);
  }, []);
  const photo = useProfilePhoto(undefined, sessionId, sessionAccountId, '/(auth)/profile-setup',
    { name, username, redirect }, restoreDraft);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function finish() {
    if (saving || photo.choosing) return;
    const handle = username.trim().replace(/^@/, '');
    if (!name.trim() || !usernamePattern.test(handle)) {
      setError('Enter your name and a username with 3 to 24 letters, numbers, or underscores.');
      return;
    }
    setError('');
    setSaving(true);
    let fallback = 'Couldn’t save your agreement to the Terms of Use. Try again.';
    let uploading = false;
    try {
      await acceptTerms();
      uploading = true;
      const avatarId = await photo.upload();
      uploading = false;
      fallback = 'Couldn’t save your profile. Try again.';
      await completeProfile(name.trim(), handle, avatarId);
    } catch (cause) {
      if (uploading) return;
      setError(await photo.describeSaveError(cause, fallback));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Set up your profile" subtitle="Friends can find you by your username." />
      <TextField label="Display name" value={name} onChangeText={(value) => { setName(value); setError(''); }} placeholder="Jules"
        autoCapitalize="words" autoComplete="name" maxLength={80} editable={!saving && !photo.choosing} />
      <TextField label="Username" hint={usernameHint} value={username} onChangeText={(value) => { setUsername(value); setError(''); }} placeholder="jules"
        autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={25} editable={!saving && !photo.choosing} />
      <ProfilePhotoField label={name || 'H'} photo={photo} disabled={saving} />
      <TermsLink />
      <Notice message={error} />
      <Button label={saving ? 'Saving…' : 'Agree to terms and save profile'} onPress={finish} disabled={saving || photo.choosing} />
      <Button label="Delete account" variant="ghost" disabled={saving}
        onPress={() => router.push('/settings/delete')} />
    </ScrollScreen>
  );
}
