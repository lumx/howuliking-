import { useCallback, useRef, useState } from 'react';
import { Redirect, useFocusEffect, useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { AccountLoadingScreen } from '@/features/account/account-loading-screen';
import { ActionFooter, Button, Dialog, ErrorState, FormSection, Header, Notice, ScrollScreen } from '@/design-system/ui';
import { ProfilePhotoField, useProfilePhoto } from '@/features/profile/profile-photo-field';
import { TermsLink } from '@/features/account/terms-consent';
import { profileReturnPath } from '@/auth-return';
import { ProfileIdentityFields, useProfileIdentity } from '@/features/profile/profile-identity-fields';
import { useSession } from '@/state';

export default function ProfileSetup() {
  const router = useRouter();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const { user, loading, sessionError, reloadProfile } = useSession();
  const returnPath = profileReturnPath(redirect);

  const complete = !loading && !sessionError && Boolean(user?.username);
  useFocusEffect(useCallback(() => {
    if (!complete) return;
    // The short friend URL resolves to the native invitation route.
    const destination = returnPath?.startsWith('/f/') ? `/friend/${returnPath.slice(3)}` : returnPath;
    router.dismissTo((destination ?? '/(tabs)') as Href);
  }, [complete, returnPath, router]));

  if (loading || complete) return <AccountLoadingScreen />;
  if (sessionError) return (
    <ScrollScreen accent="profile">
      <Header banner="profile" title="Your profile" />
      <ErrorState message="Couldn’t open your profile. Check your connection and try again."
        action={{ label: 'Try again', onPress: () => void reloadProfile() }} />
    </ScrollScreen>
  );
  if (!user) return <Redirect href={{ pathname: '/(auth)/sign-in', params: { redirect } }} />;
  return <ProfileSetupForm key={user.id} redirect={returnPath} />;
}

function ProfileSetupForm({ redirect }: { redirect?: string }) {
  const router = useRouter();
  const { sessionId, sessionAccountId, acceptTerms, completeProfile, signOut } = useSession();
  const identity = useProfileIdentity();
  const { name, username, handle, restore } = identity;
  const photo = useProfilePhoto(undefined, sessionId, sessionAccountId, '/(auth)/profile-setup',
    { name, username, redirect }, restore);
  const [error, setError] = useState('');
  const [options, setOptions] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);

  async function finish() {
    if (savingNow.current || photo.choosing) return;
    if (!identity.validate()) return;
    savingNow.current = true;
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
      const problem = await photo.describeSaveError(cause, fallback);
      if (problem.code === 'USERNAME_TAKEN') identity.showUsernameError(problem.message);
      else setError(problem.message);
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }

  const next = redirect?.startsWith('/r/') || redirect?.startsWith('/f/') ? 'your invitation'
    : redirect?.startsWith('/t/') ? 'the shared template' : undefined;
  return (
    <ScrollScreen keyboard accent="profile">
      <Header banner="profile" title="Set up your profile" subtitle={next ? `After setup, you’ll return to ${next}.` : 'Friends can find you by your username.'} />
      <ProfilePhotoField label={name || '?'} photo={photo} disabled={saving} />
      <ProfileIdentityFields identity={identity} editable={!saving && !photo.choosing} clearNotice={() => setError('')} />
      <FormSection title="Terms of Use">
        <TermsLink />
        <Notice message={error} />
        <Button label={saving ? 'Saving…' : next ? `Agree and continue to ${next}` : 'Agree to terms and save profile'} onPress={finish} disabled={saving || photo.choosing} />
      </FormSection>
      <ActionFooter>
        <Button label="Account options" variant="ghost" disabled={saving || photo.choosing} onPress={() => setOptions(true)} />
      </ActionFooter>
      {options && <Dialog title="Account options" onClose={() => setOptions(false)}>
        <Button label="Sign out" variant="secondary" onPress={() => {
          setOptions(false);
          void signOut().catch(() => setError('Couldn’t sign out. Try again.'));
        }} />
        <Button label="Delete account…" variant="danger" onPress={() => {
          setOptions(false);
          router.push('/settings/delete');
        }} />
      </Dialog>}
    </ScrollScreen>
  );
}
