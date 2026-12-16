import { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';
import { clearPicker, pickForEditor, recoveredPhoto, type ProfilePickerDraft, type ProfilePickerScreen } from '@/picker-recovery';
import { deleteDemoAvatar, saveDemoAvatar } from '@/demo-photos';
import { apiBaseUrl, isApiSessionCurrent } from '@/api';
import { describeApiError } from '@/api-errors';
import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { CropPreview, usePhotoSize } from '@/features/photos/crop-preview';
import { AvatarEditor } from '@/features/photos/avatar-editor';
import { Button, ButtonRow, Notice, ScreenModal, useContentWidth } from '@/design-system/ui';
import { spacing, themedStyles, typography } from '@/design-system/tokens';
import { PhotoPreparationError } from '@/prepare-photo';
import { centeredPhotoFrame, frameRectangles, photoSizeAfterRotation, type PhotoFrame } from '@/photo-framing';
import { discardUploadFiles, PhotoPendingError, PhotoProcessingError, prepareUpload, processSquarePhoto, type PreparedUpload } from '@/photo-uploads';

type AvatarSelection = { uri: string; key: string; frame?: PhotoFrame };
type PendingAvatar = { uri: string; frame: PhotoFrame };

function startFraming(uri: string): PendingAvatar {
  return { uri, frame: centeredPhotoFrame(randomUUID()) };
}

export function useProfilePhoto(existingId: string | null | undefined, sessionId: string | undefined, accountId: string | undefined,
    screen: ProfilePickerScreen, draft: ProfilePickerDraft, restoreDraft: (restored: ProfilePickerDraft) => void) {
  const demo = sessionId === 'demo:me';
  const owner = demo ? 'me' : accountId;
  const [selection, setSelection] = useState<AvatarSelection | null>();
  const [framing, setFraming] = useState<PendingAvatar>();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [flagged, setFlagged] = useState(false);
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
      if (!current || !intent || (!demo && !isApiSessionCurrent(sessionId))) return;
      if (intent.profile) restoreDraft(intent.profile);
      const previousPhoto = intent.profile?.previousPhoto;
      if (previousPhoto) setSelection({ uri: previousPhoto, key: randomUUID(), frame: intent.profile?.previousFrame });
      else if (previousPhoto === null) setSelection(null);
      if (intent.uri) setFraming(startFraming(intent.uri));
      if (!intent.uri && !intent.canceled) setError('Photo selection was interrupted. Choose your picture again.');
      void clearPicker(intent.id).catch(() => {});
    }).catch(() => { if (current) setError('Couldn’t restore your picture. Choose it again.'); }).finally(() => {
      if (current) setHandledPicker(resumePicker);
    });
    return () => { current = false; };
  }, [restoring, resumePicker, owner, screen, sessionId, restoreDraft, demo]);

  function discardPrepared() {
    if (prepared.current) discardUploadFiles(prepared.current.key, 'AVATAR');
    prepared.current = undefined;
  }

  async function choose() {
    if (!sessionId || !owner || restoring || framing || choosingNow.current) return;
    choosingNow.current = true;
    setChoosing(true);
    setFlagged(false);
    setError('');
    try {
      const result = await pickForEditor(owner, {
        screen, profile: { ...draft, previousPhoto: selection === null ? null : selection?.uri, previousFrame: selection?.frame },
      }, () => ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: false, quality: 1,
      }));
      if (!result.canceled && (demo || isApiSessionCurrent(sessionId))) {
        setFraming(startFraming(result.assets[0].uri));
      }
    } catch {
      setError('Couldn’t open your photo library. Try again.');
    } finally {
      choosingNow.current = false;
      setChoosing(false);
    }
  }

  function cancelFraming() {
    setFraming(undefined);
  }

  function applyFraming(frame: PhotoFrame) {
    if (!framing || !sessionId || (!demo && !isApiSessionCurrent(sessionId))) return;
    discardPrepared();
    setSelection({ uri: framing.uri, key: randomUUID(), frame });
    setFraming(undefined);
  }

  function remove() {
    discardPrepared();
    setSelection(null);
    setFlagged(false);
    setError('');
  }

  async function upload() {
    if (!selection || !sessionId) return selection === null ? null : undefined;
    setError('');
    if (uploaded.current?.key === selection.key) return uploaded.current.id;
    try {
      if (demo) {
        const id = await saveDemoAvatar(selection.uri, selection.key, selection.frame);
        uploaded.current = { key: selection.key, id };
        return id;
      }
      if (prepared.current?.key !== selection.key) {
        const next = await prepareUpload(selection.uri, selection.key, undefined, selection.frame);
        if (activeKey.current !== next.key || !isApiSessionCurrent(sessionId)) {
          discardUploadFiles(next.key, 'AVATAR');
          throw new Error('The profile photo selection changed.');
        }
        prepared.current = next;
      }
      const id = await processSquarePhoto(prepared.current, sessionId, () => {
        if (activeKey.current === selection.key && isApiSessionCurrent(sessionId)) setChecking(true);
      });
      if (activeKey.current !== selection.key || !isApiSessionCurrent(sessionId)) {
        throw new Error('The profile photo selection changed.');
      }
      uploaded.current = { key: selection.key, id };
      discardPrepared();
      return id;
    } catch (cause) {
      if (demo) {
        setError('Couldn’t save this photo on your device. Try another photo.');
        throw cause;
      }
      if (activeKey.current !== selection.key || !isApiSessionCurrent(sessionId)) throw cause;
      if (cause instanceof PhotoProcessingError) {
        discardPrepared();
        const rejected = cause.code === 'PHOTO_FLAGGED';
        setFlagged(rejected);
        setSelection(rejected ? undefined : { ...selection, key: randomUUID() });
        setError(cause.message);
      } else if (cause instanceof PhotoPendingError) {
        setError(cause.message);
      } else if (cause instanceof PhotoPreparationError) {
        discardPrepared();
        setError(cause.message);
      } else {
        const problem = await describeApiError(cause, 'Couldn’t upload the profile picture. Try again.');
        if (problem.code === 'IDEMPOTENCY_MISMATCH') {
          discardPrepared();
          setSelection({ ...selection, key: randomUUID() });
          setError('Save again to retry uploading your selected photo.');
        } else {
          setError(problem.message);
        }
      }
      throw cause;
    } finally {
      setChecking(false);
    }
  }

  function contactSupport() {
    void Linking.openURL(apiBaseUrl + '/support').catch(() => setError('Couldn’t open support. Visit ' + apiBaseUrl + '/support.'));
  }

  async function describeSaveError(cause: unknown, fallback: string) {
    // The local JPEG is durable only once the profile references it. A retry renders a fresh copy.
    if (demo && selection && uploaded.current?.key === selection.key) {
      const { id } = uploaded.current;
      uploaded.current = undefined;
      deleteDemoAvatar(id);
    }
    const problem = await describeApiError(cause, fallback);
    if (problem.code === 'PHOTO_NOT_FOUND' && selection && uploaded.current?.key === selection.key) {
      uploaded.current = undefined;
      setSelection({ ...selection, key: randomUUID() });
      return { ...problem, message: 'The upload expired. Save again to upload your selected photo.' };
    }
    return problem;
  }

  return { avatarId: selection === null ? null : existingId, selection, sessionId, framing,
    error, checking, flagged, contactSupport, choosing: choosing || restoring || Boolean(framing), choose, remove, upload, describeSaveError,
    cancelFraming, applyFraming,
    reframe: () => { if (selection?.frame) setFraming({ uri: selection.uri, frame: selection.frame }); } };
}

export function ProfilePhotoField({ label, photo, disabled }: {
  label: string;
  photo: ReturnType<typeof useProfilePhoto>;
  disabled: boolean;
}) {
  const styles = useStyles();
  const { onLayout, availableWidth, fontScale } = useContentWidth();
  const stack = availableWidth - 64 - spacing.sm < (photo.selection || photo.avatarId ? 280 : 136) * fontScale;
  const hasPhoto = Boolean(photo.selection || photo.avatarId);
  const { selection, framing } = photo;
  const { dimensions } = usePhotoSize(selection?.frame ? selection.uri : undefined);
  const oriented = dimensions && photoSizeAfterRotation(dimensions, selection?.frame?.rotation);
  const crop = oriented && selection?.frame && frameRectangles(oriented.width, oriented.height, selection.frame).thumb;
  return (
    <>
      <Text accessibilityRole="header" style={styles.label}>Profile photo</Text>
      <Text style={styles.hint}>Optional. Visible to your friends.</Text>
      <View onLayout={onLayout} style={[styles.photo, stack && styles.stackedPhoto]}>
        {selection && dimensions && crop
          ? <CropPreview uri={selection.uri} dimensions={dimensions} crop={crop} frame={selection.frame}
            width={64} circle label="Selected profile photo" />
          : <ProfileAvatar label={label} assetId={photo.avatarId} sessionId={photo.sessionId}
            uri={selection?.frame ? undefined : selection?.uri} size={64} />}
        <View style={stack ? styles.stackedActions : styles.photoActions}>
          <ButtonRow>
            <Button label={hasPhoto ? 'Change photo' : 'Choose photo'} variant="secondary"
              onPress={photo.choose} disabled={disabled || photo.choosing || !photo.sessionId} />
            {hasPhoto ? <Button label="Remove photo" variant="ghost" onPress={photo.remove}
              disabled={disabled || photo.choosing} /> : null}
          </ButtonRow>
          {selection?.frame && <Button label="Adjust crop" variant="ghost" onPress={photo.reframe}
            disabled={disabled || photo.choosing} />}
        </View>
      </View>
      {photo.checking ? <Text accessibilityLiveRegion="polite" style={styles.hint}>Checking photo before saving…</Text> : null}
      {photo.error ? <Notice message={photo.error} persistent={photo.flagged}
        action={photo.flagged ? { label: 'Contact support', onPress: photo.contactSupport } : undefined} /> : null}
      {framing ? <ScreenModal onRequestClose={photo.cancelFraming}>
        <GestureHandlerRootView>
          <AvatarEditor key={framing.frame.sourceRevision} uri={framing.uri} initialFrame={framing.frame}
            onCancel={photo.cancelFraming} onApply={photo.applyFraming} />
        </GestureHandlerRootView>
      </ScreenModal> : null}
    </>
  );
}

const useStyles = themedStyles((colors) => ({
  label: { ...typography.item, color: colors.ink },
  hint: { ...typography.caption, color: colors.muted, marginTop: 2 },
  photo: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.sm },
  stackedPhoto: { flexDirection: 'column', alignItems: 'flex-start' },
  photoActions: { flex: 1, minWidth: 0 },
  stackedActions: { alignSelf: 'stretch' },
}));
