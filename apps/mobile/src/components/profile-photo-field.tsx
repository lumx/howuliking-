import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';
import { clearPicker, pickForEditor, recoveredPhoto, type ProfilePickerDraft, type ProfilePickerScreen } from '@/picker-recovery';
import { isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Notice } from '@/components/ui';
import { spacing, themedStyles, typography } from '@/theme';
import { PhotoPreparationError } from '@/prepare-photo';
import { discardUploadFiles, PhotoProcessingError, prepareUpload, processAvatar, type PreparedUpload } from '@/photo-uploads';

export function useProfilePhoto(existingId: string | null | undefined, sessionId: string | undefined, owner: string | undefined,
    screen: ProfilePickerScreen, draft: ProfilePickerDraft, restoreDraft: (restored: ProfilePickerDraft) => void) {
  const [selection, setSelection] = useState<{ uri: string; key: string } | null>();
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const choosingNow = useRef(false);
  const uploaded = useRef<{ key: string; id: string }>(undefined);
  const prepared = useRef<PreparedUpload>(undefined);
  const activeKey = useRef<string>(undefined);
  const key = selection?.key;

  useEffect(() => {
    activeKey.current = key;
    return () => {
      activeKey.current = undefined;
      if (key) discardUploadFiles(key, 'AVATAR');
    };
  }, [key, sessionId]);

  const { resumePicker } = useLocalSearchParams<{ resumePicker?: string }>();
  const [handledPicker, setHandledPicker] = useState<string>();
  const restoring = Boolean(resumePicker && owner && sessionId && resumePicker !== handledPicker);
  useEffect(() => {
    if (!restoring || !resumePicker || !owner || !sessionId) return;
    let current = true;
    void recoveredPhoto(resumePicker, owner, screen).then(intent => {
      if (!current || !intent || !isApiSessionCurrent(sessionId)) return;
      if (intent.profile) restoreDraft(intent.profile);
      const uri = intent.uri ?? intent.profile?.previousPhoto;
      if (uri) setSelection({ uri, key: randomUUID() });
      else if (uri === null) setSelection(null);
      if (!intent.uri && !intent.canceled) setError('Photo selection was interrupted. Choose your picture again.');
      void clearPicker(intent.id).catch(() => {});
    }).catch(() => { if (current) setError('Couldn’t restore your picture. Choose it again.'); }).finally(() => {
      if (current) setHandledPicker(resumePicker);
    });
    return () => { current = false; };
  }, [restoring, resumePicker, owner, screen, sessionId, restoreDraft]);

  function discardPrepared() {
    if (prepared.current) discardUploadFiles(prepared.current.key, 'AVATAR');
    prepared.current = undefined;
  }

  async function choose() {
    if (!sessionId || !owner || restoring || choosingNow.current) return;
    choosingNow.current = true;
    setChoosing(true);
    setError('');
    try {
      const result = await pickForEditor(owner, {
        screen, profile: { ...draft, previousPhoto: selection === null ? null : selection?.uri },
      }, () => ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1,
      }));
      if (!result.canceled && isApiSessionCurrent(sessionId)) {
        discardPrepared();
        setSelection({ uri: result.assets[0].uri, key: randomUUID() });
      }
    } catch {
      setError('Couldn’t open your photo library. Try again.');
    } finally {
      choosingNow.current = false;
      setChoosing(false);
    }
  }

  function remove() {
    discardPrepared();
    setSelection(null);
    setError('');
  }

  async function upload() {
    if (!selection || !sessionId) return selection === null ? null : undefined;
    setError('');
    if (uploaded.current?.key === selection.key) return uploaded.current.id;
    try {
      if (prepared.current?.key !== selection.key) {
        const next = await prepareUpload(selection.uri, selection.key);
        if (activeKey.current !== next.key || !isApiSessionCurrent(sessionId)) {
          discardUploadFiles(next.key, 'AVATAR');
          throw new Error('The profile photo selection changed.');
        }
        prepared.current = next;
      }
      const id = await processAvatar(prepared.current, sessionId);
      if (activeKey.current !== selection.key || !isApiSessionCurrent(sessionId)) {
        throw new Error('The profile photo selection changed.');
      }
      uploaded.current = { key: selection.key, id };
      discardPrepared();
      return id;
    } catch (cause) {
      if (activeKey.current !== selection.key || !isApiSessionCurrent(sessionId)) throw cause;
      if (cause instanceof PhotoProcessingError) {
        discardPrepared();
        setSelection({ uri: selection.uri, key: randomUUID() });
        setError(cause.message);
      } else if (cause instanceof PhotoPreparationError) {
        discardPrepared();
        setError(cause.message);
      } else {
        const problem = await describeApiError(cause, 'Couldn’t upload the profile picture. Try again.');
        if (problem.code === 'IDEMPOTENCY_MISMATCH') {
          discardPrepared();
          setSelection({ uri: selection.uri, key: randomUUID() });
          setError('Save again to retry uploading your selected photo.');
        } else {
          setError(problem.message);
        }
      }
      throw cause;
    }
  }

  async function describeSaveError(cause: unknown, fallback: string) {
    const problem = await describeApiError(cause, fallback);
    if (problem.code === 'PHOTO_NOT_FOUND' && selection && uploaded.current?.key === selection.key) {
      uploaded.current = undefined;
      setSelection({ uri: selection.uri, key: randomUUID() });
      return 'The upload expired. Save again to upload your selected photo.';
    }
    return problem.message;
  }

  return { avatarId: selection === null ? null : existingId, uri: selection?.uri, sessionId,
    error, choosing: choosing || restoring, choose, remove, upload, describeSaveError };
}

export function ProfilePhotoField({ label, photo, disabled }: {
  label: string;
  photo: ReturnType<typeof useProfilePhoto>;
  disabled: boolean;
}) {
  const styles = useStyles();
  const hasPhoto = Boolean(photo.uri || photo.avatarId);
  return (
    <>
      <Text accessibilityRole="header" style={styles.label}>Profile photo</Text>
      <Text style={styles.hint}>Optional. Visible to your friends.</Text>
      <View style={styles.photo}>
        <ProfileAvatar label={label} assetId={photo.avatarId} sessionId={photo.sessionId} uri={photo.uri} size={64} />
        <Button label={hasPhoto ? 'Change photo' : 'Choose photo'} variant="secondary"
          onPress={photo.choose} disabled={disabled || photo.choosing || !photo.sessionId} />
        {hasPhoto ? <Button label="Remove photo" variant="ghost" onPress={photo.remove}
          disabled={disabled || photo.choosing} /> : null}
      </View>
      <Notice message={photo.error} />
    </>
  );
}

const useStyles = themedStyles((colors) => ({
  label: { ...typography.item, color: colors.ink },
  hint: { ...typography.caption, color: colors.muted, marginTop: 2 },
  photo: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.sm },
}));
