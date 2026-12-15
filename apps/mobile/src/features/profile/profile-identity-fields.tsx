import { useCallback, useRef, useState, type ComponentRef } from 'react';
import type { TextInput } from 'react-native';
import { usernameHint, usernamePattern } from '@/api';
import type { ProfilePickerDraft } from '@/picker-recovery';
import { FormSection, TextField } from '@/design-system/ui';

export function useProfileIdentity(initialName = '', initialUsername = '') {
  const [name, setName] = useState(initialName);
  const [username, setUsername] = useState(initialUsername);
  const [nameError, setNameError] = useState('');
  const [usernameError, setUsernameError] = useState('');
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const usernameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const restore = useCallback((draft: ProfilePickerDraft) => {
    setName(draft.name); setUsername(draft.username);
  }, []);

  const handle = username.trim().replace(/^@/, '').toLowerCase();
  function validate() {
    const invalidName = !name.trim();
    const invalidHandle = !usernamePattern.test(handle);
    setNameError(invalidName ? 'Enter your display name.' : '');
    setUsernameError(invalidHandle ? 'Use 3–24 letters, numbers, or underscores.' : '');
    if (invalidName || invalidHandle) {
      requestAnimationFrame(() => (invalidName ? nameRef : usernameRef).current?.focus());
      return false;
    }
    return true;
  }
  function showUsernameError(message: string) {
    setUsernameError(message);
    requestAnimationFrame(() => usernameRef.current?.focus());
  }
  return { name, username, handle, restore, validate, showUsernameError,
    nameProps: { ref: nameRef, value: name, error: nameError, onChangeText: (value: string) => { setName(value); setNameError(''); } },
    usernameProps: { ref: usernameRef, value: username, error: usernameError, onChangeText: (value: string) => { setUsername(value); setUsernameError(''); } } };
}

export function ProfileIdentityFields({ identity, editable, clearNotice }: {
  identity: ReturnType<typeof useProfileIdentity>; editable: boolean; clearNotice: () => void;
}) {
  return <FormSection>
    <TextField label="Display name" required {...identity.nameProps} onChangeText={value => { identity.nameProps.onChangeText(value); clearNotice(); }}
      placeholder="Jules" autoCapitalize="words" autoComplete="name" maxLength={80} returnKeyType="next" spaceAfter={false}
      onSubmitEditing={() => identity.usernameProps.ref.current?.focus()} editable={editable} />
    <TextField label="Username" required hint={usernameHint} {...identity.usernameProps} onChangeText={value => { identity.usernameProps.onChangeText(value); clearNotice(); }}
      placeholder="jules" autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={25} editable={editable} />
  </FormSection>;
}
