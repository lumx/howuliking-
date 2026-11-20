import { useState } from 'react';
import { Redirect, useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { Button, ErrorText, Header, Screen, ScrollScreen, TextField } from '@/components/ui';
import { TermsLink } from '@/components/terms-consent';
import { useSession } from '@/state';

function destination(path?: string): Href {
  if (path === '/templates' || path === '/new-round') return path;
  if (typeof path === 'string' && /^\/(r|f|t)\/[\w-]{1,100}$/.test(path)) return path as Href;
  return '/(tabs)';
}

export default function ProfileSetup() {
  const router = useRouter();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { user, loading, sessionError, reloadProfile, acceptTerms, completeProfile } = useSession();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const next = destination(redirect);

  if (loading) return <Screen />;
  if (sessionError) return (
    <Screen>
      <Header title="Couldn’t open your profile" subtitle="Check your connection and try again." />
      <Button label="Try again" onPress={() => { void reloadProfile(); }} />
    </Screen>
  );
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  if (user.username) return <Redirect href={next} />;

  async function finish() {
    if (saving) return;
    const handle = username.trim().replace(/^@/, '');
    if (!name.trim() || !/^[A-Za-z0-9_]{3,24}$/.test(handle)) {
      setError('Enter your name and a username with 3 to 24 letters, numbers, or underscores.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await acceptTerms();
      await completeProfile(name.trim(), handle);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollScreen keyboard>
      <Header title="Set up your profile" subtitle="Friends can find you by your username." />
      <TextField label="Display name" value={name} onChangeText={setName} placeholder="Jules"
        autoCapitalize="words" autoComplete="name" maxLength={80} />
      <TextField label="Username" value={username} onChangeText={setUsername} placeholder="jules"
        autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={25} />
      <ErrorText>{error}</ErrorText>
      <TermsLink />
      <Button label={saving ? 'Saving…' : 'Agree to terms and save profile'} onPress={finish} disabled={saving} />
      <Button label="Delete account" variant="ghost" disabled={saving}
        onPress={() => router.push({ pathname: '/settings', params: { delete: '1' } })} />
    </ScrollScreen>
  );
}
