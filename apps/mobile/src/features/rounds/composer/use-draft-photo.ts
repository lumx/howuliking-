import { type ComponentRef, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { Image, type TextInput } from 'react-native';
import { useSession } from '@/state';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { clearPicker, pickForEditor, recoveredPhoto } from '@/picker-recovery';
import { isApiSessionCurrent } from '@/api';
import { copyDraftPhoto, deleteDraftPhoto, draftPhoto, saveRoundDraft, type RoundDraft } from '@/features/rounds/round-draft';
import { centeredPhotoFrame, type PhotoFrame } from '@/photo-framing';
import type { PhotoOverlay } from '@/photo-overlays';
import type { useRoundDraft } from './use-round-draft';

type PhotoError = { message: string; next?: 'retry' | 'settings' };
type Options = Pick<ReturnType<typeof useRoundDraft>, 'getCurrentDraft' | 'commitDraft' | 'saveEdits' | 'draft'> & {
  accountId: string;
  backgroundBusy: boolean;
  publishingNow: RefObject<boolean>;
  finished: RefObject<boolean>;
  titleField: RefObject<ComponentRef<typeof TextInput> | null>;
  setSendError: (error: undefined) => void;
};

type PickOptions = { camera: boolean; retryUri?: string; templateId?: string; restoreId?: string };

export function useDraftPhoto({ accountId, backgroundBusy, publishingNow, finished, titleField,
  setSendError, draft, getCurrentDraft, commitDraft, saveEdits }: Options) {
  const { sessionId, demoMode } = useSession();
  const { resumePicker } = useLocalSearchParams<{ resumePicker?: string }>();
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [choosingPhoto, setChoosingPhoto] = useState(false);
  const [handledPicker, setHandledPicker] = useState<string>();
  const pickingPhoto = useRef(false);
  const restoringPhoto = Boolean(resumePicker && sessionId && resumePicker !== handledPicker);
  const photoBusy = choosingPhoto || restoringPhoto || preparingPhoto;
  const [photoError, setPhotoError] = useState<PhotoError>();
  const [unsavedPhoto, setUnsavedPhoto] = useState<string>();
  const editorVisit = useRef<object>(undefined);
  useFocusEffect(useCallback(() => {
    editorVisit.current = {};
    return () => { editorVisit.current = undefined; };
  }, []));

  const draftLoaded = Boolean(draft);
  const isPhotoSessionCurrent = useCallback(
    () => demoMode || !sessionId || isApiSessionCurrent(sessionId),
    [demoMode, sessionId],
  );

  const updatePhotoEdits = useCallback((frame: PhotoFrame, overlays: PhotoOverlay[]) => {
    const current = getCurrentDraft();
    if (!current || !current.photoName || current.publishPending || publishingNow.current || pickingPhoto.current
      || finished.current || !isPhotoSessionCurrent()) return;
    const next = { ...current, photoFrame: frame, photoOverlays: overlays.length ? overlays : undefined,
      photoDetailName: undefined, photoThumbnailName: undefined, assetId: undefined, photoRejected: false };
    setSendError(undefined);
    void saveEdits(next).then(saved => {
      if (!saved) return;
      deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
    });
  }, [accountId, getCurrentDraft, isPhotoSessionCurrent, saveEdits, finished, pickingPhoto, publishingNow, setSendError]);

  // Keep one original for this editing session. Unreferenced files are also swept on startup.
  const [previous, setPrevious] = useState<Pick<RoundDraft, 'photoName' | 'photoFrame' | 'photoOverlays'>>();
  const retainedName = useRef<string>(undefined);
  useEffect(() => () => {
    if (retainedName.current) deleteDraftPhoto(draftPhoto(accountId, retainedName.current));
  }, [accountId]);

  async function restorePhoto() {
    const current = getCurrentDraft();
    if (!current || !previous?.photoName || backgroundBusy || current.publishPending || publishingNow.current ||
        pickingPhoto.current || finished.current || !isPhotoSessionCurrent()) return;
    pickingPhoto.current = true;
    setChoosingPhoto(true);
    try {
      if (!draftPhoto(accountId, previous.photoName)) {
        setPrevious(undefined);
        retainedName.current = undefined;
        setPhotoError({ message: 'The previous photo is no longer available.' });
        return;
      }
      retainedName.current = undefined;
      await commitDraft({ ...current, ...previous, photoDetailName: undefined, photoThumbnailName: undefined,
        assetId: undefined, photoRejected: false });
      setPrevious(undefined);
      setUnsavedPhoto(undefined);
      setPhotoError(undefined);
      setSendError(undefined);
      deleteDraftPhoto(draftPhoto(accountId, current.photoName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
      deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
    } catch {
      retainedName.current = previous.photoName;
      setPhotoError({ message: 'Couldn’t restore the previous photo. Try again.' });
    } finally {
      pickingPhoto.current = false;
      setChoosingPhoto(false);
    }
  }

  const pickPhoto = useCallback(async ({ camera, retryUri, templateId, restoreId }: PickOptions) => {
    const current = getCurrentDraft();
    const visit = editorVisit.current;
    if (!current || backgroundBusy || pickingPhoto.current || publishingNow.current || finished.current ||
        !visit || (restoringPhoto && !restoreId) || (current.publishPending && !restoreId)) return;
    pickingPhoto.current = true;
    setChoosingPhoto(true);
    const stillEditing = () => editorVisit.current === visit && isPhotoSessionCurrent();
    const canSave = () => {
      const latest = getCurrentDraft();
      return stillEditing() && latest === current && !finished.current;
    };
    let selected = retryUri;
    try {
      if (restoreId) {
        const intent = await recoveredPhoto(restoreId, accountId, '/new-round', current.idempotencyKey);
        if (!canSave() || !intent || current.publishPending) return;
        selected = intent.uri;
        if (!selected) {
          if (!intent.canceled) setPhotoError({ message: 'Photo selection was interrupted. Choose your photo again.' });
          return;
        }
      } else if (!selected) {
        if (camera) {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!canSave()) return;
          if (!permission.granted) {
            setPhotoError(permission.canAskAgain
              ? { message: 'Camera access is off. Try taking a photo again or choose one from your library.' }
              : { message: 'Camera access is off. Enable it in Settings or choose a photo from your library.', next: 'settings' });
            return;
          }
        }
        const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
        await saveRoundDraft(accountId, current);
        if (!canSave()) return;
        const result = await pickForEditor(accountId, {
          screen: '/new-round', draft: current.idempotencyKey, templateId,
        },
          () => camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
        if (!canSave() || result.canceled) return;
        selected = result.assets[0].uri;
      }
      setPreparingPhoto(true);
      setUnsavedPhoto(selected);
      const photo = await copyDraftPhoto(accountId, selected, randomUUID());
      try {
        const size = await Image.getSize(photo.uri).catch(() => undefined);
        if (!canSave() || !size || !(size.width > 0 && size.height > 0)) {
          deleteDraftPhoto(photo);
          if (canSave()) {
            setUnsavedPhoto(undefined);
            setPhotoError({ message: 'Couldn’t open this photo. Choose a different photo.' });
          }
          return;
        }
        await commitDraft({ ...current, step: 'moment', photoName: photo.name, photoDetailName: undefined,
          photoThumbnailName: undefined, photoFrame: centeredPhotoFrame(randomUUID(), 'wide'), photoOverlays: undefined,
          assetId: undefined, photoRejected: false });
        if (retainedName.current) deleteDraftPhoto(draftPhoto(accountId, retainedName.current));
        const retain = stillEditing() && !current.photoRejected && !current.assetId && draftPhoto(accountId, current.photoName);
        retainedName.current = retain ? current.photoName : undefined;
        setPrevious(retain ? { photoName: current.photoName, photoFrame: current.photoFrame, photoOverlays: current.photoOverlays } : undefined);
        if (!retain) deleteDraftPhoto(draftPhoto(accountId, current.photoName));
        deleteDraftPhoto(draftPhoto(accountId, current.photoDetailName));
        deleteDraftPhoto(draftPhoto(accountId, current.photoThumbnailName));
      } catch (cause) {
        deleteDraftPhoto(photo);
        throw cause;
      }
      if (!current.title && !current.photoName && !restoreId && current.step === 'moment') {
        requestAnimationFrame(() => { if (stillEditing()) titleField.current?.focus(); });
      }
      setUnsavedPhoto(undefined);
      setSendError(undefined);
      setPhotoError(undefined);
    } catch {
      if (stillEditing()) setPhotoError(selected
        ? { message: 'Couldn’t save the selected photo. Try saving it again or choose another photo.', next: 'retry' }
        : { message: restoreId ? 'Couldn’t restore your photo. Choose it again.' : camera
          ? 'Couldn’t open the camera. Try again or choose a photo.' : 'Couldn’t open the photo library. Try again.' });
    } finally {
      if (restoreId) {
        setHandledPicker(restoreId);
        if (stillEditing()) void clearPicker(restoreId).catch(() => {});
      }
      pickingPhoto.current = false;
      setChoosingPhoto(false);
      setPreparingPhoto(false);
    }
  }, [accountId, backgroundBusy, commitDraft, getCurrentDraft, restoringPhoto, isPhotoSessionCurrent,
    finished, publishingNow, setSendError, titleField]);

  useFocusEffect(useCallback(() => {
    if (!restoringPhoto || !resumePicker || !draftLoaded || backgroundBusy) return;
    let current = true;
    void Promise.resolve().then(() => { if (current) return pickPhoto({ camera: false, restoreId: resumePicker }); });
    return () => { current = false; };
  }, [restoringPhoto, resumePicker, draftLoaded, backgroundBusy, pickPhoto]));

  return {
    photoError, setPhotoError, unsavedPhoto, pickingPhoto, preparingPhoto, restoringPhoto, photoBusy,
    restorePhoto: previous && !draft?.photoRejected && !draft?.assetId ? restorePhoto : undefined,
    updatePhotoEdits, pickPhoto,
  };
}
