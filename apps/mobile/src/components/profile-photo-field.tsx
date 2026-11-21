import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { isApiSessionCurrent, uploadPhoto } from '@/api';
import { describeApiError } from '@/api-errors';
import { ProfileAvatar } from '@/components/profile-avatar';
import { Button, Notice } from '@/components/ui';
import { spacing, themedStyles, typography } from '@/theme';
import { PhotoPreparationError } from '@/prepare-photo';

export function useProfilePhoto(existingId: string | null | undefined, sessionId?: string) {
  const [selection, setSelection] = useState<{ uri: string; key: string } | null>();
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const choosingNow = useRef(false);
  const uploaded = useRef<{ key: string; id: string }>(undefined);

  async function choose() {
    if (!sessionId || choosingNow.current) return;
    choosingNow.current = true;
    setChoosing(true);
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1,
      });
      if (!result.canceled && isApiSessionCurrent(sessionId)) {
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
    setSelection(null);
    setError('');
  }

  async function upload() {
    if (!selection || !sessionId) return selection === null ? null : undefined;
    setError('');
    if (uploaded.current?.key === selection.key) return uploaded.current.id;
    try {
      const { id } = await uploadPhoto(selection.uri, sessionId, 'AVATAR', selection.key);
      uploaded.current = { key: selection.key, id };
      return id;
    } catch (cause) {
      if (cause instanceof PhotoPreparationError) {
        setError(cause.message);
      } else {
        const problem = await describeApiError(cause, 'Couldn’t upload the profile picture. Try again.');
        if (problem.code === 'IDEMPOTENCY_MISMATCH') {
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
      return 'The upload expired. Save again to upload your selected photo.';
    }
    return problem.message;
  }

  return { avatarId: selection === null ? null : existingId, uri: selection?.uri, sessionId,
    error, choosing, choose, remove, upload, describeSaveError };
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
