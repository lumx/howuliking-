import { useRef, useState } from 'react';
import { useNavigation, useRouter } from 'expo-router';
import { AccountScreen } from '@/features/account/account-screen';
import { exitScreen } from '@/features/navigation/done-button';
import { ProfilePhotoField, useProfilePhoto } from '@/features/profile/profile-photo-field';
import { ActionFooter, Button, ScreenHeader, Notice, ScrollScreen } from '@/design-system/ui';
import { ProfileIdentityFields, useProfileIdentity } from '@/features/profile/profile-identity-fields';
import { useSession } from '@/state';

export default function EditProfile() {
  const { user } = useSession();
  return (
    <AccountScreen banner="profile" destination="/edit-profile" title="Edit profile" signInMessage="Sign in to edit your profile."
      exitLabel="Back" exitFallback="/(tabs)/profile">
      <ProfileForm key={user?.id} />
    </AccountScreen>
  );
}

function ProfileForm() {
  const router = useRouter();
  const navigation = useNavigation();
  const { sessionId, sessionAccountId, user, completeProfile } = useSession();
  const identity = useProfileIdentity(user?.displayName, user?.username);
  const { name, username, handle, restore } = identity;
  const photo = useProfilePhoto(user?.avatarId, sessionId, sessionAccountId, '/edit-profile',
    { name, username }, restore);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [error, setError] = useState<string>();

  async function save() {
    if (savingNow.current || photo.choosing) return;
    if (!identity.validate()) return;
    savingNow.current = true;
    setSaving(true);
    setError(undefined);
    let uploading = true;
    try {
      const nextAvatar = await photo.upload();
      uploading = false;
      await completeProfile(name.trim(), handle, nextAvatar);
    } catch (cause) {
      if (uploading) return;
      const problem = await photo.describeSaveError(cause, 'Couldn’t save your profile. Try again.');
      if (problem.code === 'USERNAME_TAKEN') identity.showUsernameError(problem.message);
      else setError(problem.message);
      return;
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
    if (navigation.isFocused()) exitScreen(router, '/(tabs)/profile');
  }

  return (
    <ScrollScreen keyboard accent="profile">
      <ScreenHeader banner="profile" title="Edit profile"
        back={{ label: "Cancel editing", disabled: saving, onPress: () => exitScreen(router, '/(tabs)/profile') }} />
      <ProfilePhotoField label={name || 'H'} photo={photo} disabled={saving} />
      <ProfileIdentityFields identity={identity} editable={!saving && !photo.choosing} clearNotice={() => setError('')} />
      <ActionFooter>
        <Notice message={error ?? ''} />
        <Button label={saving ? 'Saving…' : 'Save changes'} onPress={save} disabled={saving || photo.choosing} />
      </ActionFooter>
    </ScrollScreen>
  );
}
