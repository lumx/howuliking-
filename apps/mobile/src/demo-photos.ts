import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import type { ImageSourcePropType } from 'react-native';
import { demoFixtureAssetId } from './demo-data.ts';
import { deletePhotoFile, PhotoPreparationError, preparePhoto } from '@/prepare-photo';
import { draftPhoto, type RoundDraft } from '@/features/rounds/round-draft';

function demoPhotoFile(assetId: string, thumbnail: boolean) {
  return new File(Paths.document, `hul-demo-round-${assetId}-${thumbnail ? 'thumbnail' : 'detail'}.jpg`);
}

export function demoRoundPhoto(assetId = demoFixtureAssetId, thumbnail = false): ImageSourcePropType {
  if (assetId === demoFixtureAssetId) return require('../store/artwork/review-karaoke.jpg');
  return { uri: demoPhotoFile(assetId, thumbnail).uri };
}

export async function saveDemoRoundPhotos(owner: string, draft: RoundDraft) {
  const source = draftPhoto(owner, draft.photoName);
  const detail = draftPhoto(owner, draft.photoDetailName);
  const thumbnail = draftPhoto(owner, draft.photoThumbnailName);
  if (!source && !(detail && thumbnail)) throw new PhotoPreparationError();

  // A retry replaces any orphaned copies left before the round record was committed.
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, draft.idempotencyKey);
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const detailFile = demoPhotoFile(id, false);
  const thumbnailFile = demoPhotoFile(id, true);
  const discardPhotos = () => {
    deletePhotoFile(detailFile);
    deletePhotoFile(thumbnailFile);
  };
  const rendered = detail && thumbnail ? undefined
    : await preparePhoto(source!.uri, 'ROUND', draft.photoFrame, undefined, draft.photoOverlays, { renderLocalThumbnail: true });
  try {
    const large = rendered?.file ?? detail;
    const small = rendered?.thumbnail ?? thumbnail;
    if (!large || !small) throw new PhotoPreparationError();
    discardPhotos();
    await large.copy(detailFile);
    await small.copy(thumbnailFile);
    return { id, discardPhotos };
  } catch (error) {
    discardPhotos();
    throw error;
  } finally {
    deletePhotoFile(rendered?.file);
    deletePhotoFile(rendered?.thumbnail);
  }
}

export async function saveDemoAvatar(uri: string, key: string, frame?: RoundDraft['photoFrame']) {
  const rendered = await preparePhoto(uri, 'AVATAR', frame);
  const target = new File(Paths.document, `hul-demo-avatar-${key}.jpg`);
  try {
    await rendered.file.copy(target);
    return key;
  } catch (error) {
    deletePhotoFile(target);
    throw error;
  } finally {
    deletePhotoFile(rendered.file);
  }
}

export function deleteDemoAvatar(id: string) {
  if (/^[0-9a-f-]{36}$/.test(id)) deletePhotoFile(new File(Paths.document, `hul-demo-avatar-${id}.jpg`));
}

export function clearDemoRoundPhotos() {
  const photo = /^hul-demo-round-[0-9a-f-]{36}-(?:detail|thumbnail)\.jpg$/;
  for (const file of Paths.document.list()) {
    if (file instanceof File && (photo.test(file.name) || /^hul-demo-avatar-[0-9a-f-]{36}\.jpg$/.test(file.name))) deletePhotoFile(file);
  }
}
