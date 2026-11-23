import { useState } from 'react';
import { Redirect, useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { Button, ErrorState, Header, Notice, Screen, ScrollScreen, TextField } from '@/components/ui';
import { ProfilePhotoField, useProfilePhoto } from '@/components/profile-photo-field';
import { TermsLink } from '@/components/terms-consent';
import { useSession } from '@/state';

function destination(path?: string): Href {
  if (path === '/activity' || path === '/templates' || path === '/new-round') return path;
  if (typeof path === 'string' && /^\/(r|f|t)\/[\w-]{1,100}$/.test(path)) return path as Href;
  return '/(tabs)';
}

export default function ProfileSetup() {
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { user, loading, sessionError, reloadProfile } = useSession();
  const next = destination(redirect);

  if (loading) return <Screen />;
  if (sessionError) return (
    <ScrollScreen>
      <Header title="Your profile" />
      <ErrorState message="Couldn’t open your profile. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => void reloadProfile() }} />
    </ScrollScreen>
  );
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (user.username) return <Redirect href={next} />;
  return <ProfileSetupForm key={user.id} />;
}

function ProfileSetupForm() {
  const router = useRouter();
  const { sessionId, acceptTerms, completeProfile } = useSession();
  const photo = useProfilePhoto(undefined, sessionId);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function finish() {
    if (saving || photo.choosing) return;
    const handle = username.trim().replace(/^@/, '');
    if (!name.trim() || !/^[A-Za-z0-9_]{3,24}$/.test(handle)) {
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
        autoCapitalize="words" autoComplete="name" maxLength={80} editable={!saving} />
      <TextField label="Username" value={username} onChangeText={(value) => { setUsername(value); setError(''); }} placeholder="jules"
        autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={25} editable={!saving} />
      <ProfilePhotoField label={name || 'H'} photo={photo} disabled={saving} />
      <TermsLink />
      <Notice message={error} />
      <Button label={saving ? 'Saving…' : 'Agree to terms and save profile'} onPress={finish} disabled={saving || photo.choosing} />
      <Button label="Delete account" variant="ghost" disabled={saving}
        onPress={() => router.push({ pathname: '/settings', params: { delete: '1' } })} />
    </ScrollScreen>
  );
}
